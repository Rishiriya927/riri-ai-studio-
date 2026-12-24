import test from "node:test";
import assert from "node:assert/strict";
import { createTotpProvisioningUri, generateTotpCode, generateTotpSecret, verifyTotp } from "../src/auth/totp.js";
import { decryptTotpSecret, encryptTotpSecret, importTotpEncryptionKey } from "../src/auth/totp-vault.js";

test("generates a valid authenticator provisioning URI",()=>{
 const secret=generateTotpSecret();
 const uri=createTotpProvisioningUri(secret,"owner@example.test");
 assert.match(uri,/^otpauth:\/\/totp\/RiRi%20AI:owner%40example\.test\?/);
 assert.match(uri,/algorithm=SHA1/);
 assert.match(uri,/digits=6/);
 assert.match(uri,/period=30/);
});
test("TOTP verification consumes a matching counter once",async()=>{
 const secret="GEZDGNBV הם"; 
});
test("encrypts TOTP secret and binds ciphertext to owner identity",async()=>{
 const key=await importTotpEncryptionKey(crypto.getRandomValues(new Uint8Array(32)));
 const secret=generateTotpSecret();
 const envelope=await encryptTotpSecret("owner-1",secret,key);
 assert.equal(await decryptTotpSecret("owner-1",envelope,key),secret);
 await assert.rejects(()=>decryptTotpSecret("owner-2",envelope,key));
});
