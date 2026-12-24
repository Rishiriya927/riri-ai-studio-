import test from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const cache = new Map();
async function loadTypeScriptModule(filePath) {
  const absolute = resolve(filePath);
  if (cache.has(absolute)) return cache.get(absolute);
  const fs = await import("node:fs");
  let compiled = ts.transpileModule(fs.readFileSync(absolute, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
  }).outputText;
  const imports = [...compiled.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)];
  for (const match of imports) {
    let dep = resolve(dirname(absolute), match[1]);
    if (!/\.[cm]?js$|\.ts$/.test(dep)) dep += ".ts";
    const depUrl = await loadTypeScriptModule(dep);
    compiled = compiled.replaceAll('"' + match[1] + '"', '"' + depUrl + '"')
      .replaceAll("'" + match[1] + "'", "'" + depUrl + "'");
  }
  const url = "data:text/javascript;base64," + Buffer.from(compiled).toString("base64");
  cache.set(absolute, url);
  return url;
}
const source = fileURLToPath(new URL("../packages/owner-auth/src/owner-mfa-enrollment.ts", import.meta.url));
const enrollment = await import(await loadTypeScriptModule(source));

function setup() {
  const state = { enabled: false, record: null, challenge: null, challengeConsumed: false, calls: [] };
  const dependencies = {
    credentials: { async verify(input, context) {
      state.calls.push(["credential", input.credential, context.attemptId]);
      return input.credential === "correct-owner-credential"
        ? { ok: true, ownerId: "owner-1" } : { ok: false };
    } },
    secrets: {
      async get(ownerId) { return state.record && state.record.ownerId === ownerId ? state.record : null; },
      async createPending(ownerId, encryptedSecret) {
        if (state.record) return false;
        state.record = { ownerId, encryptedSecret, mfaEnabled: false };
        return true;
      },
      async enableAfterVerifiedEnrollment(ownerId) {
        if (!state.record || state.record.ownerId !== ownerId || state.record.mfaEnabled) return false;
        state.record.mfaEnabled = true;
        state.enabled = true;
        return true;
      }
    },
    challenges: {
      async begin(ownerId, context) {
        state.challenge = { id: "11111111-1111-4111-8111-111111111111", ownerId, attemptId: context.attemptId, expiresAt: Date.now() + 60000 };
        return state.challenge;
      },
      async verifyTotpChallenge(ownerId, challengeId, attemptId, secret, code, counters) {
        state.calls.push(["verify-totp", ownerId, challengeId, attemptId, secret, code]);
        if (state.challengeConsumed || !state.challenge || state.challenge.ownerId !== ownerId ||
            state.challenge.id !== challengeId || state.challenge.attemptId !== attemptId ||
            secret !== "JBSWY3DPEHPK3PXP" || code !== "123456") return false;
        state.challengeConsumed = true;
        return true;
      }
    },
    counters: {},
    encryptionKey: {},
    generateSecret: () => "JBSWY3DPEHPK3PXP",
    encryptSecret: async (ownerId, secret) => "encrypted:" + ownerId + ":" + secret,
    decryptSecret: async (ownerId, envelope) => {
      assert.equal(envelope, "encrypted:" + ownerId + ":JBSWY3DPEHPK3PXP");
      return "JBSWY3DPEHPK3PXP";
    },
    provisioningUri: (secret, account) => "otpauth://totp/" + account + "?secret=" + secret
  };
  return { state, dependencies };
}

test("MFA enrollment rejects invalid credentials before creating a secret or challenge", async () => {
  const { state, dependencies } = setup();
  const result = await enrollment.beginOwnerMfaEnrollment(
    { credential: "incorrect-owner-credential" }, { sourceKey: "edge-ip-hash-input" }, dependencies
  );
  assert.equal(result, null);
  assert.equal(state.record, null);
  assert.equal(state.challenge, null);
});

test("MFA enrollment stores only an encrypted pending secret and returns provisioning data once", async () => {
  const { state, dependencies } = setup();
  const result = await enrollment.beginOwnerMfaEnrollment(
    { credential: "correct-owner-credential" }, { sourceKey: "edge-ip-hash-input" }, dependencies
  );
  assert.ok(result);
  assert.equal(result.secret, "JBSWY3DPEHPK3PXP");
  assert.match(result.provisioningUri, /^otpauth:\/\/totp\//);
  assert.equal(state.record.encryptedSecret, "encrypted:owner-1:JBSWY3DPEHPK3PXP");
  assert.equal(state.record.mfaEnabled, false);
  assert.equal(result.attemptId, state.challenge.attemptId);
  assert.equal(result.challengeId, state.challenge.id);
});

test("MFA enrollment never overwrites an existing pending or enabled authenticator", async () => {
  const { state, dependencies } = setup();
  state.record = { ownerId: "owner-1", encryptedSecret: "existing-envelope", mfaEnabled: false };
  const result = await enrollment.beginOwnerMfaEnrollment(
    { credential: "correct-owner-credential" }, { sourceKey: "edge-ip-hash-input" }, dependencies
  );
  assert.equal(result, null);
  assert.equal(state.record.encryptedSecret, "existing-envelope");
  assert.equal(state.challenge, null);
});

test("MFA enrollment requires matching owner-bound challenge and successful TOTP before enabling", async () => {
  const { state, dependencies } = setup();
  const start = await enrollment.beginOwnerMfaEnrollment(
    { credential: "correct-owner-credential" }, { sourceKey: "edge-ip-hash-input" }, dependencies
  );
  const ok = await enrollment.completeOwnerMfaEnrollment({
    credential: "correct-owner-credential", attemptId: start.attemptId,
    challengeId: start.challengeId, code: "123456"
  }, { sourceKey: "edge-ip-hash-input" }, dependencies);
  assert.equal(ok, true);
  assert.equal(state.enabled, true);
  assert.equal(state.record.mfaEnabled, true);
});

test("MFA enrollment rejects replay, wrong source, wrong challenge and invalid codes", async () => {
  const { dependencies } = setup();
  const start = await enrollment.beginOwnerMfaEnrollment(
    { credential: "correct-owner-credential" }, { sourceKey: "edge-ip-hash-input" }, dependencies
  );
  const wrongSource = await enrollment.completeOwnerMfaEnrollment({
    credential: "correct-owner-credential", attemptId: start.attemptId,
    challengeId: start.challengeId, code: "123456"
  }, { sourceKey: "different-edge-source" }, dependencies);
  assert.equal(wrongSource, false);
  const badCode = await enrollment.completeOwnerMfaEnrollment({
    credential: "correct-owner-credential", attemptId: start.attemptId,
    challengeId: start.challengeId, code: "12x456"
  }, { sourceKey: "edge-ip-hash-input" }, dependencies);
  assert.equal(badCode, false);
  const wrongChallenge = await enrollment.completeOwnerMfaEnrollment({
    credential: "correct-owner-credential", attemptId: start.attemptId,
    challengeId: "22222222-2222-4222-8222-222222222222", code: "123456"
  }, { sourceKey: "edge-ip-hash-input" }, dependencies);
  assert.equal(wrongChallenge, false);
  const accepted = await enrollment.completeOwnerMfaEnrollment({
    credential: "correct-owner-credential", attemptId: start.attemptId,
    challengeId: start.challengeId, code: "123456"
  }, { sourceKey: "edge-ip-hash-input" }, dependencies);
  assert.equal(accepted, true);
  const replay = await enrollment.completeOwnerMfaEnrollment({
    credential: "correct-owner-credential", attemptId: start.attemptId,
    challengeId: start.challengeId, code: "123456"
  }, { sourceKey: "edge-ip-hash-input" }, dependencies);
  assert.equal(replay, false);
});


test("MFA enrollment passes owner credentials byte-for-byte without trimming", async () => {
  const { dependencies } = setup();
  let received;
  dependencies.credentials.verify = async input => {
    received = input.credential;
    return { ok: true, ownerId: "owner-1" };
  };
  const credential = "  leading-and-trailing-space  ";
  await enrollment.beginOwnerMfaEnrollment(
    { credential }, { sourceKey: "edge-ip-hash-input" }, dependencies
  );
  assert.equal(received, credential);
});
