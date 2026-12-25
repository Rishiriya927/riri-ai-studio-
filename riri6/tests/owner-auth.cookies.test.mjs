import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../packages/owner-auth/src/cookies.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { sessionCookie, csrfCookie, generateCsrfToken, validateBrowserRequest, readSessionCookie, clearSessionCookie } = await import(moduleUrl);

test("session cookie is Secure, HttpOnly, host-only and strict same-site", () => {
  const value = sessionCookie("a".repeat(64), 1800);
  assert.match(value, /Secure/);
  assert.match(value, /HttpOnly/);
  assert.match(value, /SameSite=Strict/);
  assert.match(value, /Path=\//);
  assert.equal(readSessionCookie(new Request("https://hq.example.test", { headers: { cookie: value.split(";")[0] } })), "a".repeat(64));
  assert.match(clearSessionCookie(), /Max-Age=0/);
});

test("CSRF token uses secure random bytes and cookie is separate from HttpOnly session", () => {
  const token = generateCsrfToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.match(csrfCookie(token, 1800), /Secure/);
  assert.doesNotMatch(csrfCookie(token, 1800), /HttpOnly/);
});

test("unsafe browser requests require exact origin and matching double-submit CSRF token", () => {
  const token = "b".repeat(64);
  const allowed = new Request("https://api.example.test/api/projects", { method: "POST", headers: {
    origin: "https://hq.example.test", cookie: "__Host-riri_csrf=" + token, "x-csrf-token": token
  } });
  assert.equal(validateBrowserRequest(allowed, "https://hq.example.test"), true);
  const missing = new Request("https://api.example.test/api/projects", { method: "POST", headers: { origin: "https://hq.example.test" } });
  assert.equal(validateBrowserRequest(missing, "https://hq.example.test"), false);
  const wrongOrigin = new Request("https://api.example.test/api/projects", { method: "POST", headers: {
    origin: "https://evil.example", cookie: "__Host-riri_csrf=" + token, "x-csrf-token": token
  } });
  assert.equal(validateBrowserRequest(wrongOrigin, "https://hq.example.test"), false);
});

test("safe GET requires a matching Origin or Referer and rejects missing source", () => {
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: { origin: "https://hq.example.test" } }), "https://hq.example.test"), true);
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: { referer: "https://hq.example.test/app" } }), "https://hq.example.test"), true);
  assert.equal(validateBrowserRequest(new Request("https://api.example.test"), "https://hq.example.test"), false);
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: { origin: "https://evil.example" } }), "https://hq.example.test"), false);
});

test("rejects non-serialized Origin URLs and contradictory Origin/Referer pairs", () => {
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: { origin: "https://hq.example.test/path" } }), "https://hq.example.test"), false);
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: {
    origin: "https://hq.example.test", referer: "https://evil.example/page"
  } }), "https://hq.example.test"), false);
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: { origin: "https://hq.example.test/" } }), "https://hq.example.test"), false);
});

test("malformed configured origin fails closed", () => {
  assert.equal(validateBrowserRequest(new Request("https://api.example.test", { headers: { origin: "https://hq.example.test" } }), "not-a-url"), false);
});
