import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;

const source=readFileSync(fileURLToPath(new URL("../packages/owner-auth/src/session-issuer.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const issuer=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));

test("session issuance persists only a SHA-256 digest and leaves MFA unverified",async()=>{
  let stored;
  const result=await issuer.issueOwnerSession("owner-1",{async create(session){stored=session;}},1000,60000);
  assert.equal(stored,result.session);
  assert.equal(result.token.length,64);
  assert.match(result.token,/^[a-f0-9]{64}$/);
  assert.match(stored.tokenDigest,/^[a-f0-9]{64}$/);
  assert.notEqual(stored.tokenDigest,result.token);
  assert.equal(stored.mfaVerified,false);
  assert.equal(stored.createdAt,1000);
  assert.equal(stored.expiresAt,61000);
  assert.equal(typeof stored.id,"string");
});

test("session issuance rejects invalid owner, timestamp and lifetime before persistence",async()=>{
  let writes=0;
  const repository={async create(){writes++;}};
  await assert.rejects(issuer.issueOwnerSession(" ",repository,1000,60000),/Owner id/);
  await assert.rejects(issuer.issueOwnerSession("owner-1",repository,Number.NaN,60000),/timestamp/);
  await assert.rejects(issuer.issueOwnerSession("owner-1",repository,1000,0),/lifetime/);
  await assert.rejects(issuer.issueOwnerSession("owner-1",repository,1000,86400001),/lifetime/);
  assert.equal(writes,0);
});
