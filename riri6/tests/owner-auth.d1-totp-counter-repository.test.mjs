import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/owner-auth/src/d1-totp-counter-repository.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { D1TotpCounterRepository } = await import(moduleUrl);

function fakeDb(changes = 1, success = true) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      calls.push({ sql });
      return {
        bind(...values) {
          calls[calls.length - 1].values = values;
          return { async run() { return { success, meta: { changes } }; } };
        }
      };
    }
  };
}

test("TOTP counter is atomically advanced only for an enabled owner and a strictly newer counter", async () => {
  const db = fakeDb(1);
  const repo = new D1TotpCounterRepository(db);
  assert.equal(await repo.consumeCounter("owner-1", 12345), true);
  assert.match(db.calls[0].sql, /^UPDATE owner_totp_credentials SET last_used_counter = \?/);
  assert.match(db.calls[0].sql, /mfa_enabled = 1 AND last_used_counter < \?/);
  assert.deepEqual(db.calls[0].values.slice(0,1), [12345]);
  assert.equal(db.calls[0].values[2], "owner-1");
  assert.equal(db.calls[0].values[3], 12345);
});

test("a previously consumed counter or disabled owner is rejected by the conditional update", async () => {
  const db = fakeDb(0);
  const repo = new D1TotpCounterRepository(db);
  assert.equal(await repo.consumeCounter("owner-1", 12345), false);
});

test("database failures and malformed owner/counter inputs fail closed", async () => {
  const db = fakeDb(0, false);
  const repo = new D1TotpCounterRepository(db);
  await assert.rejects(() => repo.consumeCounter("owner-1", 1), /update failed/);
  await assert.rejects(() => repo.consumeCounter(" ", 1), /owner identifier/);
  await assert.rejects(() => repo.consumeCounter("owner-1", -1), /counter/);
  await assert.rejects(() => repo.consumeCounter("owner-1", 1.5), /counter/);
});
