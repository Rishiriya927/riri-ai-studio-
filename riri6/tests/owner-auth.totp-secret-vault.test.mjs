import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/owner-auth/src/totp-secret-vault.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { importTotpEncryptionKey, encryptTotpSecret, decryptTotpSecret } = await import(moduleUrl);

async function testKey() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return importTotpEncryptionKey(raw);
}

test("TOTP secret round-trips through AES-256-GCM envelope encryption", async () => {
  const key = await testKey();
  const secret = "JBSWY3DPEHPK3PXP";
  const envelope = await encryptTotpSecret("owner-1", secret, key);
  assert.match(envelope, /^v1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$/);
  assert.equal(envelope.includes(secret), false);
  assert.equal(await decryptTotpSecret("owner-1", envelope, key), secret);
});

test("same secret uses a fresh random IV for each encryption", async () => {
  const key = await testKey();
  const first = await encryptTotpSecret("owner-1", "JBSWY3DPEHPK3PXP", key);
  const second = await encryptTotpSecret("owner-1", "JBSWY3DPEHPK3PXP", key);
  assert.notEqual(first, second);
});

test("ciphertext cannot be moved to another owner or altered", async () => {
  const key = await testKey();
  const envelope = await encryptTotpSecret("owner-1", "JBSWY3DPEHPK3PXP", key);
  await assert.rejects(() => decryptTotpSecret("owner-2", envelope, key), /authentication failed/);
  const parts = envelope.split(".");
  const bytes = Buffer.from(parts[2], "base64url");
  bytes[0] ^= 1;
  parts[2] = bytes.toString("base64url");
  await assert.rejects(() => decryptTotpSecret("owner-1", parts.join("."), key), /authentication failed/);
});

test("invalid key sizes, malformed envelopes and invalid secrets are rejected", async () => {
  await assert.rejects(() => importTotpEncryptionKey(new Uint8Array(16)), /32 bytes/);
  const key = await testKey();
  await assert.rejects(() => encryptTotpSecret("owner-1", "not-a-secret", key), /Invalid TOTP secret/);
  await assert.rejects(() => decryptTotpSecret("owner-1", "v2.a.b", key), /Invalid encrypted/);
});
