import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/owner-auth/src/d1-owner-auth-repositories.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { D1OwnerMfaChallengeRepository, hashOwnerCredential, D1OwnerCredentialVerifier } = await import(moduleUrl);

function fakeDb(firstRow, changes = 1, success = true) {
 const calls=[];
 return {calls,prepare(sql){calls.push({sql});return {bind(...values){calls[calls.length-1].values=values;return {async first(){return firstRow},async run(){return {success,meta:{changes}}}}}}}};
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
 assert.match(db.calls[0].sql,/attempts = attempts \\+ 1/);
 assert.equal(await repo.consumeSuccess("owner-1","challenge-1","attempt-1"),true);
 assert.match(db.calls[1].sql,/consumed_at = \\?/);
});

test("failed challenge attempts are atomically bounded and challenge success is one-time", async()=>{
 const row={id:"challenge-1",owner_id:"owner-1",attempt_id:"attempt-1",expires_at:Date.now()+60_000,attempts:0,consumed_at:null};
 const db=fakeDb(row,1);
 const repo=new D1OwnerMfaChallengeRepository(db,60_000,5);
 assert.deepEqual(await repo.verify("owner-1","challenge-1","123456",{attemptId:"attempt-1",sourceKey:"s"}),{ok:false});
 assert.match(db.calls[1].sql,/attempts = attempts \+ 1/);
 assert.equal(await repo.consumeSuccess("owner-1","challenge-1","attempt-1"),true);
 assert.match(db.calls[2].sql,/consumed_at = \?/);
});


test("owner credential hashes use salted PBKDF2 and verifier returns only server-stored owner identity", async()=>{
 const credential="a-strong-test-password-123";
 const hash=await hashOwnerCredential(credential,310000);
 assert.match(hash,/^pbkdf2-sha256\\$310000\\$/);
 const row={owner_id:"owner-verified",credential_hash:hash};
 const db=fakeDb(row);
 const verifier=new D1OwnerCredentialVerifier(db);
 assert.deepEqual(await verifier.verify({credential},{attemptId:"a",sourceKey:"s"}),{ok:true,ownerId:"owner-verified"});
 assert.deepEqual(await verifier.verify({credential:"incorrect-password-123"},{attemptId:"b",sourceKey:"s"}),{ok:false});
});
