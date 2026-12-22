import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
const source=readFileSync(fileURLToPath(new URL("../packages/owner-auth/src/session.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const auth=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const token="t".repeat(48);
const session={id:"s1",ownerId:"owner-1",tokenDigest:await auth.digestSessionToken(token),createdAt:100,expiresAt:1000,mfaVerified:true};
const repo={async getByDigest(digest){return digest===session.tokenDigest?session:null;},async revoke(id,at){session.revokedAt=at;}};
test("session token is stored as a digest and valid owner session resolves",async()=>{assert.notEqual(session.tokenDigest,token);assert.equal((await auth.validateOwnerSession(token,repo,200)).ownerId,"owner-1");});
test("session validation rejects expired, revoked and non-MFA sessions",async()=>{await assert.rejects(auth.validateOwnerSession(token,repo,1000),/expired/);session.mfaVerified=false;await assert.rejects(auth.validateOwnerSession(token,repo,200),/MFA/);session.mfaVerified=true;session.revokedAt=150;await assert.rejects(auth.validateOwnerSession(token,repo,200),/revoked/);});
test("session revocation is idempotent",async()=>{session.revokedAt=undefined;await auth.revokeOwnerSession(session,repo,250);assert.equal(session.revokedAt,250);await auth.revokeOwnerSession(session,repo,300);assert.equal(session.revokedAt,250);});

test("session validation rejects future-created and malformed timestamp records",async()=>{
  session.revokedAt=undefined;
  const originalCreatedAt=session.createdAt;
  const originalExpiresAt=session.expiresAt;
  session.createdAt=201;
  await assert.rejects(auth.validateOwnerSession(token,repo,200),/timestamps/);
  session.createdAt=100;
  session.expiresAt=99;
  await assert.rejects(auth.validateOwnerSession(token,repo,200),/timestamps/);
  session.expiresAt=Number.NaN;
  await assert.rejects(auth.validateOwnerSession(token,repo,200),/timestamps/);
  session.createdAt=originalCreatedAt;
  session.expiresAt=originalExpiresAt;
});
test("session validation rejects an invalid current timestamp",async()=>{
  await assert.rejects(auth.validateOwnerSession(token,repo,Number.NaN),/validation timestamp/);
});

test("session token digest is deterministic lowercase SHA-256 hex",async()=>{
  const first=await auth.digestSessionToken(token);
  const second=await auth.digestSessionToken(token);
  assert.equal(first,second);
  assert.match(first,/^[a-f0-9]{64}$/);
});

test("session token digest rejects tokens outside the supported length",async()=>{
  await assert.rejects(auth.digestSessionToken("short"),/length is invalid/);
  await assert.rejects(auth.digestSessionToken("x".repeat(513)),/length is invalid/);
});

test("session digest rejects non-string runtime inputs",async()=>{
  await assert.rejects(auth.digestSessionToken(null),/length is invalid/);
  await assert.rejects(auth.digestSessionToken(123),/length is invalid/);
});

test("session revocation rejects malformed session records before repository access",async()=>{
  let called=false;
  const guardedRepo={async getByDigest(){return null;},async revoke(){called=true;}};
  await assert.rejects(auth.revokeOwnerSession({...session,id:" "},guardedRepo,250),/Session id is required/);
  await assert.rejects(auth.revokeOwnerSession({...session,createdAt:Number.NaN},guardedRepo,250),/revocation timestamp/);
  assert.equal(called,false);
});
