import test from "node:test";
import assert from "node:assert/strict";
import { createPasswordHash, verifyPassword } from "../src/auth/password.js";

test("creates salted PBKDF2-SHA256 hashes and verifies correct passwords", async () => {
  const password = "Correct-Horse-Battery-42!";
  const salt = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  const hash = await createPasswordHash(password, { salt, iterations: 310000 });
  assert.match(hash, /^pbkdf2-sha256\$310000\$/);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword("incorrect-password", hash), false);
});

test("uses a fresh random salt by default", async () => {
  const first = await createPasswordHash("Long-Enough-Password-123!");
  const second = await createPasswordHash("Long-Enough-Password-123!");
  assert.notEqual(first.split("$")[2], second.split("$")[2]);
});

test("rejects malformed hashes and weak or excessive work factors", async () => {
  assert.equal(await verifyPassword("anything", "plain-text"), false);
  assert.equal(await verifyPassword("anything", "pbkdf2-sha256$1$abc$def"), false);
  assert.equal(await verifyPassword("anything", "pbkdf2-sha256$999999999$abc$def"), false);
  assert.equal(await verifyPassword("anything", "pbkdf2-sha256$310000$bad*salt$bad"), false);
});

test("rejects weak password inputs and unsafe hash parameters", async () => {
  await assert.rejects(() => createPasswordHash("short"), /password_length_invalid/);
  await assert.rejects(() => createPasswordHash("Long-Enough-Password-123!", { iterations: 1 }), /password_iterations_invalid/);
  await assert.rejects(() => createPasswordHash("Long-Enough-Password-123!", { salt: new Uint8Array(4) }), /password_salt_invalid/);
});
