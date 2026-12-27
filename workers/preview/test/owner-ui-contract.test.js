import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const studioPath = resolve(process.cwd(), "../../riri6/preview-site/studio/index.html");
const proxyPath = resolve(process.cwd(), "../../riri6/preview-site/functions/api/[[path]].js");
const authPath = resolve(process.cwd(), "src/auth/owner-auth.js");
const studio = readFileSync(studioPath, "utf8");
const proxy = readFileSync(proxyPath, "utf8");
const auth = readFileSync(authPath, "utf8");

test("Owner Security UI uses the backend's canonical bootstrap and MFA routes", () => {
  for (const route of [
    "/api/auth/bootstrap",
    "/api/auth/mfa/enroll",
    "/api/auth/mfa/enroll/verify",
    "/api/auth/login",
    "/api/auth/mfa/verify",
    "/api/auth/session",
    "/api/auth/logout"
  ]) {
    assert.ok(studio.includes(route), `Studio UI is missing ${route}`);
    assert.ok(auth.includes(route), `Owner auth handler is missing ${route}`);
  }
  assert.match(studio, /bootstrapToken:token,password/);
  assert.match(studio, /challengeId:ownerEnrollment\.challengeId,code/);
  assert.match(studio, /challengeId:challenge\.challengeId,code/);
  assert.match(studio, /ownerRequest\('\/api\/auth\/session',null,'GET'\)/);
});

test("Owner auth requests are proxied to the hardened preview API without moving other staging APIs", () => {
  assert.match(proxy, /incoming\.pathname\.startsWith\("\/api\/auth\/"\)/);
  assert.match(proxy, /https:\/\/riri6-api-preview\.udaandigitalstudio533\.workers\.dev/);
  assert.match(proxy, /https:\/\/riri-ai-business-os-6-staging\.udaandigitalstudio533\.workers\.dev/);
  assert.match(proxy, /\\? OWNER_AUTH_API_ORIGIN/);
  assert.match(proxy, /: STAGING_API_ORIGIN/);
});

test("Owner Security UI no longer calls retired auth endpoint contracts", () => {
  for (const retiredRoute of [
    "/api/auth/bootstrap/first-owner",
    "/api/auth/mfa/enroll/start",
    "/api/auth/mfa/enroll/complete",
    "/api/auth/login/challenge",
    "/api/auth/login/complete",
    "/api/owner/summary"
  ]) {
    assert.equal(studio.includes(retiredRoute), false, `Retired route remains: ${retiredRoute}`);
  }
});
