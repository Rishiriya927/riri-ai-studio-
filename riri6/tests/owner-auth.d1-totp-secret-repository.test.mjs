import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/owner-auth/src/d1-owner-totp-secret-repository.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { D1OwnerTotpSecretRepository } = await import(moduleUrl);

function fakeDb({ row = null, changes = 1, success = true } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      calls.push({ sql });
      return {
        bind(...values) {
          calls[calls.length - 1].values = values;
          return {
            async first() { return row; },
            async run() { return { success, meta: { changes } }; }
          };
        }
      };
    }
  };
}

test("reads only a structurally valid encrypted TOTP envelope and maps MFA state", async () => {
  const db = fakeDb({ row: { owner_id: "owner-1", encrypted_secret: "v1.aabb.ccdd", mfa_enabled: 1 } });
  const repo = new D1OwnerTotpSecretRepository(db);
  assert.deepEqual(await repo.get("owner-1"), { ownerId: "owner-1", encryptedSecret: "v1.aabb.ccdd", mfaEnabled: true });
  assert.match(db.calls[0].sql, /FROM owner_totp_credentials WHERE owner_id = \?/);
});

test("missing records return null and malformed persisted records fail closed", async () => {
  assert.equal(await new D1OwnerTotpSecretRepository(fakeDb()).get("owner-1"), null);
  const malformed = fakeDb({ row: { owner_id: "owner-1", encrypted_secret: "plaintext-secret", mfa_enabled: 1 } });
  await assert.rejects(() => new D1OwnerTotpSecretRepository(malformed).get("owner-1"), /Invalid owner TOTP credential record/);
});

test("pending enrollment is inserted disabled and never overwrites an existing enrollment", async () => {
  const db = fakeDb({ changes: 1 });
  assert.equal(await new D1OwnerTotpSecretRepository(db).createPending("owner-1", "v1.aabb.ccdd", 1000), true);
  assert.match(db.calls[0].sql, /last_used_counter, mfa_enabled, created_at, updated_at/);
  assert.match(db.calls[0].sql, /VALUES \(\?, \?, -1, 0, \?, \?\) ON CONFLICT\(owner_id\) DO NOTHING/);
  assert.deepEqual(db.calls[0].values, ["owner-1", "v1.aabb.ccdd", 1000, 1000]);
  assert.equal(await new D1OwnerTotpSecretRepository(fakeDb({ changes: 0 })).createPending("owner-1", "v1.aabb.ccdd", 1000), false);
});

test("MFA is enabled only through a conditional pending-record update", async () => {
  const db = fakeDb({ changes: 1 });
  assert.equal(await new D1OwnerTotpSecretRepository(db).enableAfterVerifiedEnrollment("owner-1", 2000), true);
  assert.match(db.calls[0].sql, /SET mfa_enabled = 1/);
  assert.match(db.calls[0].sql, /WHERE owner_id = \? AND mfa_enabled = 0 AND encrypted_secret <> ''/);
  assert.equal(await new D1OwnerTotpSecretRepository(fakeDb({ changes: 0 })).enableAfterVerifiedEnrollment("owner-1", 2000), false);
});

test("invalid owner ids, envelopes, timestamps and D1 failures are rejected", async () => {
  const repo = new D1OwnerTotpSecretRepository(fakeDb({ success: false }));
  await assert.rejects(() => repo.get(" "), /owner identifier/);
  await assert.rejects(() => repo.createPending("owner-1", "plaintext"), /encrypted TOTP secret/);
  await assert.rejects(() => repo.createPending("owner-1", "v1.aabb.ccdd", -1), /timestamp/);
  await assert.rejects(() => repo.createPending("owner-1", "v1.aabb.ccdd", 1000), /creation failed/);
  await assert.rejects(() => repo.enableAfterVerifiedEnrollment("owner-1", 1000), /activation failed/);
});
