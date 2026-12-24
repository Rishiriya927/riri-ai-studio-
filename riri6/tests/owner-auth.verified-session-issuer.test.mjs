import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/owner-auth/src/verified-session-issuer.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { beginOwnerLogin, completeOwnerLogin } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

function setup({ credentialOk = true, mfaOk = true, mfaOwner = "owner-1", mfaChallenge = "11111111-1111-4111-8111-111111111111" } = {}) {
  const calls = { credential: [], begin: [], verify: [], sessions: [] };
  const deps = {
    credentials: { async verify(input, context) { calls.credential.push({ input, context }); return credentialOk ? { ok: true, ownerId: "owner-1" } : { ok: false }; } },
    mfa: {
      async begin(ownerId, context) { calls.begin.push({ ownerId, context }); return { id: mfaChallenge, ownerId, attemptId: context.attemptId, expiresAt: Date.now() + 60000 }; },
      async verify(ownerId, challengeId, response, context) { calls.verify.push({ ownerId, challengeId, response, context }); return mfaOk ? { ok: true, ownerId: mfaOwner, challengeId: mfaChallenge } : { ok: false }; }
    },
    sessions: { async create(session) { calls.sessions.push(session); } }
  };
  return { deps, calls };
}
const context = { sourceKey: "server-derived-source" };
const credential = { credential: "a-long-test-credential" };
const attempt = "22222222-2222-4222-8222-222222222222";
const challenge = "11111111-1111-4111-8111-111111111111";

test("begin verifies credential and returns only server-generated challenge metadata", async () => {
  const { deps, calls } = setup();
  const result = await beginOwnerLogin(credential, context, deps);
  assert.ok(result);
  assert.equal(result.attemptId, calls.begin[0].context.attemptId);
  assert.equal(result.challengeId, challenge);
  assert.equal(Object.hasOwn(result, "ownerId"), false);
  assert.equal(calls.begin[0].ownerId, "owner-1");
});

test("failed credential never creates an MFA challenge", async () => {
  const { deps, calls } = setup({ credentialOk: false });
  assert.equal(await beginOwnerLogin(credential, context, deps), null);
  assert.equal(calls.begin.length, 0);
});

test("only matching credential and MFA verification issue an MFA-verified opaque session", async () => {
  const { deps, calls } = setup();
  const result = await completeOwnerLogin({ credential: credential.credential, attemptId: attempt, challengeId: challenge, code: "123456" }, context, deps, 1000, 60000);
  assert.ok(result);
  assert.equal(result.session.mfaVerified, true);
  assert.equal(result.session.ownerId, "owner-1");
  assert.equal(result.token.length, 64);
  assert.notEqual(result.session.tokenDigest, result.token);
  assert.equal(calls.sessions.length, 1);
  assert.equal(calls.sessions[0].mfaVerified, true);
  assert.equal(calls.verify[0].context.attemptId, attempt);
});

test("failed or mismatched MFA never creates a session", async () => {
  for (const options of [{ mfaOk: false }, { mfaOwner: "different-owner" }, { mfaChallenge: "33333333-3333-4333-8333-333333333333" }]) {
    const { deps, calls } = setup(options);
    const result = await completeOwnerLogin({ credential: credential.credential, attemptId: attempt, challengeId: challenge, code: "123456" }, context, deps, 1000);
    assert.equal(result, null);
    assert.equal(calls.sessions.length, 0);
  }
});

test("invalid inputs and session lifetimes fail closed", async () => {
  const { deps, calls } = setup();
  assert.equal(await completeOwnerLogin({ credential: "short", attemptId: attempt, challengeId: challenge, code: "123456" }, context, deps), null);
  assert.equal(await completeOwnerLogin({ credential: credential.credential, attemptId: "bad", challengeId: challenge, code: "123456" }, context, deps), null);
  assert.equal(calls.sessions.length, 0);
  await assert.rejects(() => completeOwnerLogin({ credential: credential.credential, attemptId: attempt, challengeId: challenge, code: "123456" }, context, deps, 1000, 0), /lifetime/);
});
