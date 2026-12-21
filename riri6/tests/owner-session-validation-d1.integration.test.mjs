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

const auth = await loadTypeScript("../packages/owner-auth/src/session.ts");
const { issueOwnerSession } = await loadTypeScript("../packages/owner-auth/src/session-issuer.ts");
const { D1OwnerSessionRepository } = await loadTypeScript("../packages/owner-auth/src/d1-session-repository.ts");

function createMemoryD1() {
  const rows = new Map();
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        async run() {
          if (sql.startsWith("INSERT INTO owner_sessions")) {
            const [id, ownerId, tokenDigest, createdAt, expiresAt, mfaVerified] = values;
            if (rows.has(id)) return { success: false, meta: { changes: 0 } };
            rows.set(id, {
              id,
              owner_id: ownerId,
              token_digest: tokenDigest,
              created_at: createdAt,
              expires_at: expiresAt,
              revoked_at: null,
              mfa_verified: mfaVerified,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_sessions")) {
            const [revokedAt, id] = values;
            const row = rows.get(id);
            if (!row || row.revoked_at !== null) return { success: true, meta: { changes: 0 } };
            row.revoked_at = revokedAt;
            return { success: true, meta: { changes: 1 } };
          }
          throw new Error("Unexpected SQL in memory D1 test: " + sql);
        },
        async first() {
          if (sql.startsWith("SELECT") && sql.includes("WHERE token_digest = ?")) {
            const [digest] = values;
            return [...rows.values()].find(row => row.token_digest === digest) ?? null;
          }
          throw new Error("Unexpected SQL in memory D1 test: " + sql);
        },
      };
    },
  };
  return { db, rows };
}

test("issued owner session validates through D1 lookup and remains MFA-gated", async () => {
  const { db, rows } = createMemoryD1();
  const repository = new D1OwnerSessionRepository(db);
  const issued = await issueOwnerSession("owner-1", repository, 1_000, 60_000);

  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].token_digest, issued.session.tokenDigest);
  assert.equal([...rows.values()][0].mfa_verified, 0);
  await assert.rejects(auth.validateOwnerSession(issued.token, repository, 2_000), /MFA verification required/);

  const session = await auth.validateOwnerSession(issued.token, repository, 2_000, false);
  assert.equal(session.id, issued.session.id);
  assert.equal(session.ownerId, "owner-1");
});

test("revoking an issued owner session makes subsequent D1-backed validation fail", async () => {
  const { db, rows } = createMemoryD1();
  const repository = new D1OwnerSessionRepository(db);
  const issued = await issueOwnerSession("owner-2", repository, 5_000, 60_000);

  const session = await auth.validateOwnerSession(issued.token, repository, 6_000, false);
  await auth.revokeOwnerSession(session, repository, 7_000);

  assert.equal(rows.get(session.id).revoked_at, 7_000);
  await assert.rejects(auth.validateOwnerSession(issued.token, repository, 8_000, false), /Session has been revoked/);
});

test("unknown token is rejected by D1-backed session validation", async () => {
  const { db } = createMemoryD1();
  const repository = new D1OwnerSessionRepository(db);
  await assert.rejects(auth.validateOwnerSession("x".repeat(48), repository, 10_000, false), /Unauthenticated/);
});
