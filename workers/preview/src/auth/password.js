// PBKDF2 password verifier for an owner hash stored as a Worker secret.
// Format: pbkdf2-sha256$iterations$salt-base64url$derived-key-base64url
const PREFIX = "pbkdf2-sha256";
const MIN_ITERATIONS = 310000;
const MAX_ITERATIONS = 1000000;
const KEY_BYTES = 32;

function decodeBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("invalid_hash_encoding");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function createPasswordHash(password, options = {}) {
  if (typeof password !== "string" || password.length < 12 || password.length > 1024) {
    throw new TypeError("password_length_invalid");
  }
  const iterations = options.iterations ?? MIN_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new RangeError("password_iterations_invalid");
  }
  const salt = options.salt ? new Uint8Array(options.salt) : crypto.getRandomValues(new Uint8Array(16));
  if (salt.length < 16 || salt.length > 64) throw new RangeError("password_salt_invalid");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    KEY_BYTES * 8
  );
  return `${PREFIX}$${iterations}$${encodeBase64Url(salt)}$${encodeBase64Url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, encodedHash) {
  if (typeof password !== "string" || typeof encodedHash !== "string" || password.length > 1024) return false;
  const parts = encodedHash.split("$");
  if (parts.length !== 4 || parts[0] !== PREFIX) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) return false;
  let salt;
  let expected;
  try {
    salt = decodeBase64Url(parts[2]);
    expected = decodeBase64Url(parts[3]);
  } catch {
    return false;
  }
  if (salt.length < 16 || salt.length > 64 || expected.length !== KEY_BYTES) return false;
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    KEY_BYTES * 8
  ));
  let difference = 0;
  for (let i = 0; i < KEY_BYTES; i++) difference |= bits[i] ^ expected[i];
  return difference === 0;
}
