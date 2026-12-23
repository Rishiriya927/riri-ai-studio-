import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const totpSource = readFileSync(new URL("../packages/owner-auth/src/totp.ts", import.meta.url), "utf8");
const totpJs = ts.transpileModule(totpSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const totpUrl = "data:text/javascript;base64," + Buffer.from(totpJs).toString("base64");
const source = readFileSync(new URL("../packages/owner-auth/src/d1-owner-auth-repositories.ts", import.meta.url), "utf8").replace('from "./totp"', 'from "' + totpUrl + '"');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { D1OwnerMfaChallengeRepository, hashOwnerCredential, D1OwnerCredentialVerifier, D1OwnerLoginRateLimiter } = await import(moduleUrl);

function fakeDb(firstRow, changes = 1, success = true, rateLimitAttempts = 1) {
 const calls=[];
 return {calls,prepare(sql){
  const call={sql}; calls.push(call);
  const statement={
   bind(...values){call.values=values;return statement;},
   async first(){if (sql.includes("owner_auth_attempt_limits") && !success) throw new Error("D1 write failed"); return sql.includes("owner_auth_attempt_limits") ? { attempts: rateLimitAttempts, window_started_at: Date.now() } : firstRow;},
   async run(){return {success,meta:{changes}};}
  };
  return statement;
 }};
}

test("MFA challenges are bound to owner and login attempt and have short expiry", async()=>{
 const db=fakeDb(null);
 const repo=new D1OwnerMfaChallengeRepository(db,60_000,5);
 const c=await repo.begin("owner-1",{attemptId:"attempt-1",sourceKey:"source"});
 assert.equal(c.ownerId,"owner-1");
 assert.equal(c.expiresAt>Date.now(),true);
 assert.match(db.calls[0].sql,/INSERT INTO owner_mfa_challenges/);
 assert.equal(db.calls[0].values[1],"owner-1");
 assert.equal(db.calls[0].values[2],"attempt-1");
});

test("failed TOTP attempts are atomically bounded and challenge success is one-time", async()=>{
 const db=fakeDb(null,1);
 const repo=new D1OwnerMfaChallengeRepository(db,60_000,5);
 assert.equal(await repo.recordFailedAttempt("owner-1","challenge-1","attempt-1"),true);
 assert.match(db.calls[0].sql,/attempts = attempts \+ 1/);
 assert.equal(await repo.consumeSuccess("owner-1","challenge-1","attempt-1"),true);
 assert.match(db.calls[1].sql,/consumed_at = \?/);
});


test("owner credential hashes use salted PBKDF2 and verifier returns only server-stored owner identity", async()=>{
 const credential="a-strong-test-password-123";
 const hash=await hashOwnerCredential(credential,310000);
 assert.match(hash,/^pbkdf2-sha256\$310000\$/);
 const row={owner_id:"owner-verified",credential_hash:hash};
 const db=fakeDb(row);
 const verifier=new D1OwnerCredentialVerifier(db);
 assert.deepEqual(await verifier.verify({credential},{attemptId:"a",sourceKey:"s"}),{ok:true,ownerId:"owner-verified"});
 assert.deepEqual(await verifier.verify({credential:"incorrect-password-123"},{attemptId:"b",sourceKey:"s"}),{ok:false});
});

test("owner credential verifier fails closed after the persistent source attempt limit", async()=>{
 const credential="a-strong-test-password-123";
 const hash=await hashOwnerCredential(credential,310000);
 const db=fakeDb({owner_id:"owner-verified",credential_hash:hash},1,true,11);
 const verifier=new D1OwnerCredentialVerifier(db);
 assert.deepEqual(await verifier.verify({credential},{attemptId:"c",sourceKey:"source-over-limit"}),{ok:false});
 assert.equal(db.calls.some(call=>call.sql.includes("SELECT owner_id, credential_hash")),false);
 assert.equal(db.calls[0].sql.includes("owner_auth_attempt_limits"),true);
});


test("TOTP challenge accepts a valid code once and rejects replay", async()=>{
 const secret="JBSWY3DPEHPK3PXP";
 const now=1_700_000_000_000;
 const totpSource=readFileSync(new URL("../packages/owner-auth/src/totp.ts",import.meta.url),"utf8");
 const totpJs=ts.transpileModule(totpSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 const totpUrl="data:text/javascript;base64,"+Buffer.from(totpJs).toString("base64");
 const {generateTotpCode}=await import(totpUrl);
 const code=await generateTotpCode(secret,now);
 const row={owner_id:"owner-1",attempt_id:"attempt-1",expires_at:now+60_000,attempts:0,consumed_at:null};
 const db=fakeDb(row,1);
 const repo=new D1OwnerMfaChallengeRepository(db,60_000,5);
 const counterRepo={async consumeCounter(){return true}};
 assert.equal(await repo.verifyTotpChallenge("owner-1","challenge-1","attempt-1",secret,code,counterRepo,now),true);
 const replayCounterRepo={async consumeCounter(){return false}};
 assert.equal(await repo.verifyTotpChallenge("owner-1","challenge-1","attempt-1",secret,code,replayCounterRepo,now),false);
});


test("persistent login throttle stores only a SHA-256 source digest", async()=>{
 const db=fakeDb(null,1,true,1);
 const limiter=new D1OwnerLoginRateLimiter(db);
 assert.equal(await limiter.allow("trusted-source-key"),true);
 assert.match(db.calls[0].values[0],/^[a-f0-9]{64}$/);
 assert.notEqual(db.calls[0].values[0],"trusted-source-key");
 assert.equal(db.calls[0].values[1] <= Date.now(),true);
});

test("persistent login throttle fails closed when D1 cannot record an attempt", async()=>{
 const db=fakeDb(null,0,false);
 const limiter=new D1OwnerLoginRateLimiter(db);
 await assert.rejects(()=>limiter.allow("trusted-source-key"),/D1 write failed/);
 assert.equal(db.calls.length,1);
});


test("persistent login throttle returns its own atomic rolling-window upsert result", async()=>{
 const calls=[];
 const now=1_800_000_000_000;
 const db={prepare(sql){
  const call={sql};calls.push(call);
  const stmt={bind(...values){call.values=values;return stmt;},async first(){return {attempts:1,window_started_at:now};}};
  return stmt;
 }};
 const limiter=new D1OwnerLoginRateLimiter(db);
 assert.equal(await limiter.allow("edge-source",now),true);
 assert.match(calls[0].sql,/ON CONFLICT\(source_key_hash\) DO UPDATE SET/);
 assert.match(calls[0].sql,/attempts = CASE WHEN/);
 assert.match(calls[0].sql,/RETURNING attempts, window_started_at/);
 assert.equal(calls.length,1,"throttle decision must not issue a racy follow-up SELECT");
 assert.equal(calls[0].values[1],now);
 assert.equal(calls[0].values[2],now);
 assert.equal(calls[0].values[3],now-15*60*1000);
 assert.equal(calls[0].values[4],now-15*60*1000);
 assert.equal(calls[0].values[5],now);
});

test("persistent login throttle rejects invalid source keys without touching D1", async()=>{
 const db=fakeDb(null);
 const limiter=new D1OwnerLoginRateLimiter(db);
 assert.equal(await limiter.allow(""),false);
 assert.equal(await limiter.allow("x".repeat(257)),false);
 assert.equal(await limiter.allow("valid",Number.NaN),false);
 assert.equal(db.calls.length,0);
});
