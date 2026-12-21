import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const path=fileURLToPath(new URL("../packages/owner-auth/src/d1-session-repository.ts",import.meta.url));
const source=readFileSync(path,"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {D1OwnerSessionRepository}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
test("D1 session adapter maps stored owner session fields",async()=>{const db={prepare(sql){return {bind(...args){this.args=args;return this;},async first(){return {id:"s1",owner_id:"owner",token_digest:"digest",created_at:10,expires_at:100,revoked_at:null,mfa_verified:1};},async run(){return {success:true,meta:{changes:1}};}};}};const repo=new D1OwnerSessionRepository(db);const row=await repo.getByDigest("a".repeat(64));assert.equal(row.ownerId,"owner");assert.equal(row.mfaVerified,true);assert.equal(row.revokedAt,undefined);});
test("D1 session adapter issues conditional revocation update",async()=>{let captured="";const db={prepare(sql){captured=sql;return {bind(){return this;},async run(){return {success:true};}};}};await new D1OwnerSessionRepository(db).revoke("s1",50);assert.match(captured,/UPDATE owner_sessions SET revoked_at/);assert.match(captured,/revoked_at IS NULL/);});

test("D1 session adapter rejects invalid revocation inputs before database access",async()=>{
  let prepared=false;
  const db={prepare(){prepared=true;throw new Error("database should not be reached");}};
  const repo=new D1OwnerSessionRepository(db);
  await assert.rejects(repo.revoke(" ",50),/Session id is required/);
  await assert.rejects(repo.revoke("s1",Number.NaN),/revocation timestamp/);
  assert.equal(prepared,false);
});

test("D1 session adapter rejects malformed token digests before database access",async()=>{
  let prepared=false;
  const db={prepare(){prepared=true;throw new Error("database should not be reached");}};
  const repo=new D1OwnerSessionRepository(db);
  await assert.rejects(repo.getByDigest("digest"),/Invalid session token digest/);
  await assert.rejects(repo.getByDigest("A".repeat(64)),/Invalid session token digest/);
  assert.equal(prepared,false);
});

test("D1 session adapter inserts a new unverified owner session",async()=>{
  let capturedSql="";
  let capturedArgs=[];
  const db={prepare(sql){capturedSql=sql;return {bind(...args){capturedArgs=args;return this;},async run(){return {success:true,meta:{changes:1}};}};}};
  const repo=new D1OwnerSessionRepository(db);
  await repo.create({id:"s-new",ownerId:"owner-1",tokenDigest:"b".repeat(64),createdAt:100,expiresAt:200,mfaVerified:false});
  assert.match(capturedSql,/INSERT INTO owner_sessions/);
  assert.deepEqual(capturedArgs,["s-new","owner-1","b".repeat(64),100,200,0]);
});

test("D1 session adapter rejects malformed session creation before database access",async()=>{
  let prepared=false;
  const db={prepare(){prepared=true;throw new Error("database should not be reached");}};
  const repo=new D1OwnerSessionRepository(db);
  const valid={id:"s-new",ownerId:"owner-1",tokenDigest:"b".repeat(64),createdAt:100,expiresAt:200,mfaVerified:false};
  await assert.rejects(repo.create({...valid,tokenDigest:"bad"}),/Invalid session token digest/);
  await assert.rejects(repo.create({...valid,expiresAt:99}),/timestamps/);
  await assert.rejects(repo.create({...valid,revokedAt:120}),/new owner session state/);
  assert.equal(prepared,false);
});

test("D1 session adapter reports failed owner session inserts",async()=>{
  const db={prepare(){return {bind(){return this;},async run(){return {success:true,meta:{changes:0}};}};}};
  await assert.rejects(new D1OwnerSessionRepository(db).create({
    id:"s-new",ownerId:"owner-1",tokenDigest:"b".repeat(64),createdAt:100,expiresAt:200,mfaVerified:false
  }),/creation failed/);
});
