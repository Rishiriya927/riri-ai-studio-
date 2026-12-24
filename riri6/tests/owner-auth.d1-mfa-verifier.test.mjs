import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

async function load(path) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const imports = [...js.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)];
  let compiled = js;
  for (const match of imports) {
    const relative = match[1];
    const dependency = new URL(relative + (relative.endsWith(".ts") ? "" : ".ts"), new URL(path, import.meta.url));
    const dependencyUrl = await load(dependency.pathname.replace(new URL(".", import.meta.url).pathname, ""));
    compiled = compiled.replaceAll('"' + relative + '"', '"' + dependencyUrl + '"').replaceAll("'" + relative + "'", "'" + dependencyUrl + "'");
  }
  return "data:text/javascript;base64," + Buffer.from(compiled).toString("base64");
}

const { D1OwnerMfaVerifier } = await import(await load("../packages/owner-auth/src/d1-owner-mfa-verifier.ts"));
const { importTotpEncryptionKey, encryptTotpSecret } = await import(await load("../packages/owner-auth/src/totp-secret-vault.ts"));
const { generateTotpSecret, generateTotpCode } = await import(await load("../packages/owner-auth/src/totp.ts"));

async function key() { return importTotpEncryptionKey(crypto.getRandomValues(new Uint8Array(32))); }
const context = { attemptId: "22222222-2222-4222-8222-222222222222", sourceKey: "server-source" };

test("MFA adapter refuses to issue challenge for missing or disabled enrollment", async () => {
  const encryptionKey = await key();
  const verifier = new D1OwnerMfaVerifier({}, encryptionKey, {
    secrets: { async get() { return null; } },
    challenges: { async begin() { throw new Error("must not begin"); } },
    counters: {},
  });
  await assert.rejects(() => verifier.begin("owner-1", context), /not enabled/);
});

test("MFA adapter decrypts owner-bound secret and verifies one-time challenge", async () => {
  const encryptionKey = await key();
  const secret = generateTotpSecret();
  const encryptedSecret = await encryptTotpSecret("owner-1", secret, encryptionKey);
  const now = 1_900_000_000_000;
  const code = await generateTotpCode(secret, now);
  const calls = { verify: [] };
  const verifier = new D1OwnerMfaVerifier({}, encryptionKey, {
    secrets: { async get(ownerId) { return { ownerId, encryptedSecret, mfaEnabled: true }; } },
    challenges: {
      async begin(ownerId, suppliedContext) { return { id: "challenge-1", ownerId, attemptId: suppliedContext.attemptId, expiresAt: now + 60000 }; },
      async verifyTotpChallenge(...args) { calls.verify.push(args); return args[3] === secret && args[4] === code; },
    },
    counters: {},
  });
  const challenge = await verifier.begin("owner-1", context);
  assert.equal(challenge.ownerId, "owner-1");
  const result = await verifier.verify("owner-1", "challenge-1", code, context);
  assert.deepEqual(result, { ok: true, ownerId: "owner-1", challengeId: "challenge-1" });
  assert.equal(calls.verify.length, 1);
  assert.equal(calls.verify[0][2], context.attemptId);
});

test("MFA adapter rejects cross-owner encrypted secret substitution", async () => {
  const encryptionKey = await key();
  const secret = generateTotpSecret();
  const encryptedSecret = await encryptTotpSecret("owner-A", secret, encryptionKey);
  const verifier = new D1OwnerMfaVerifier({}, encryptionKey, {
    secrets: { async get(ownerId) { return { ownerId, encryptedSecret, mfaEnabled: true }; } },
    challenges: { async begin() { throw new Error("unused"); }, async verifyTotpChallenge() { throw new Error("must not verify"); } },
    counters: {},
  });
  await assert.rejects(() => verifier.verify("owner-B", "challenge-1", "123456", context), /authentication failed/);
});

test("MFA adapter fails closed on malformed code and disabled MFA", async () => {
  const encryptionKey = await key();
  const verifier = new D1OwnerMfaVerifier({}, encryptionKey, {
    secrets: { async get(ownerId) { return { ownerId, encryptedSecret: "invalid", mfaEnabled: false }; } },
    challenges: { async begin() { throw new Error("unused"); }, async verifyTotpChallenge() { throw new Error("unused"); } },
    counters: {},
  });
  assert.deepEqual(await verifier.verify("owner-1", "challenge-1", "bad", context), { ok: false });
  assert.deepEqual(await verifier.verify("owner-1", "challenge-1", "123456", context), { ok: false });
});
