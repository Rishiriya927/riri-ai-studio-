import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { webcrypto } from "node:crypto";

globalThis.crypto ??= webcrypto;

async function loadTypeScript(relativePath) {
  const source = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
}

const { issueOwnerSession } = await loadTypeScript("../packages/owner-auth/src/session-issuer.ts");
const { D1OwnerSessionRepository } = await loadTypeScript("../packages/owner-auth/src/d1-session-repository.ts");

function createMockD1({ success = true, changes = 1 } = {}) {
  const state = { sql: "", args: [], success, changes };
  const db = {
    prepare(sql) {
      state.sql = sql;
      return {
        bind(...args) {
          state.args = args;
          return this;
        },
        async run() {
          return { success: state.success, meta: { changes: state.changes } };
        },
      };
    },
  };
  return { db, state };
}

test("owner session issuer persists through D1 adapter without storing the raw token", async () => {
  const { db, state } = createMockD1();
  const repository = new D1OwnerSessionRepository(db);
  const issued = await issueOwnerSession("owner-1", repository, 10_000, 60_000);

  assert.match(state.sql, /INSERT INTO owner_sessions/);
  assert.deepEqual(state.args, [
    issued.session.id,
    "owner-1",
    issued.session.tokenDigest,
    10_000,
    70_000,
    0,
  ]);
  assert.equal(state.args.includes(issued.token), false);
  assert.equal(issued.session.mfaVerified, false);
  assert.equal(issued.session.tokenDigest, await crypto.subtle.digest("SHA-256", new TextEncoder().encode(issued.token)).then(bytes =>
    Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("")
  ));
});

test("owner session issuer propagates a failed D1 insert", async () => {
  const { db } = createMockD1({ success: true, changes: 0 });
  const repository = new D1OwnerSessionRepository(db);
  await assert.rejects(issueOwnerSession("owner-1", repository, 10_000, 60_000), /creation failed/);
});

test("invalid owner input is rejected before the D1 adapter is called", async () => {
  let prepared = false;
  const repository = new D1OwnerSessionRepository({
    prepare() {
      prepared = true;
      throw new Error("database should not be reached");
    },
  });
  await assert.rejects(issueOwnerSession(" ", repository, 10_000, 60_000), /Owner id/);
  assert.equal(prepared, false);
});
