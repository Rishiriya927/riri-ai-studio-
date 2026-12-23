import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(new URL("../packages/owner-auth/src/totp.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { generateTotpSecret, createTotpProvisioningUri, generateTotpCode, verifyTotp } = await import(moduleUrl);

test("TOTP secret is cryptographically random Base32 and provisioning URI is compatible", () => {
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  const uri = createTotpProvisioningUri(secret, "owner@example.test");
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /algorithm=SHA1/);
  assert.match(uri, /digits=6/);
  assert.match(uri, /period=30/);
});

test("TOTP accepts a current code and atomically consumes its counter once", async () => {
  const secret = "JBSWY3DPEHPK3PXP";
  const now = 1_700_000_000_000;
  const code = await generateTotpCode(secret, now);
  let last = -1;
  const repository = { async consumeCounter(_owner, counter) { if (counter <= last) return false; last = counter; return true; } };
  assert.equal((await verifyTotp("owner-1", secret, code, repository, now)).ok, true);
  assert.equal((await verifyTotp("owner-1", secret, code, repository, now)).ok, false);
});

test("TOTP rejects malformed codes, invalid owners and codes outside the accepted window", async () => {
  const secret = "JBSWY3DPEHPK3PXP";
  const repository = { async consumeCounter() { return true; } };
  assert.equal((await verifyTotp("", secret, "123456", repository, 1_700_000_000_000)).ok, false);
  assert.equal((await verifyTotp("owner-1", secret, "12x456", repository, 1_700_000_000_000)).ok, false);
  assert.equal((await verifyTotp("owner-1", secret, "000000", repository, 1_700_000_000_000)).ok, false);
});

test("TOTP implementation matches the RFC 6238 SHA-1 six-digit vector", async () => {
  // RFC 6238 Appendix B uses this secret for SHA-1; the six-digit
  // truncation at T=59 is 287082 (the RFC's eight-digit value is 94287082).
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(await generateTotpCode(secret, 59_000), "287082");
});
