/**
 * AES-256-GCM envelope encryption for authenticator-app TOTP secrets.
 *
 * The raw 32-byte key must be provisioned as a server-only secret and imported
 * at runtime. Never store the raw key or plaintext TOTP secret in D1/logs.
 * Owner ID is authenticated as additional data to prevent cross-account swaps.
 */
const VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const encoder = new TextEncoder();
const BASE32_SECRET = /^[A-Z2-7]{16,128}$/;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\\+/g, "-").replace(/\\//g, "_");
}

function decodeBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid encrypted TOTP secret");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  let binary: string;
  try { binary = atob(base64); } catch { throw new Error("Invalid encrypted TOTP secret"); }
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (encodeBase64Url(bytes) !== value) throw new Error("Invalid encrypted TOTP secret");
  return bytes;
}

function additionalData(ownerId: string): Uint8Array {
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
    throw new Error("Invalid TOTP owner identifier");
  }
  return encoder.encode("riri6:totp-secret:v1:" + ownerId.trim());
}

/** Import a server-provisioned 256-bit key. Do not call with browser-supplied material. */
export async function importTotpEncryptionKey(rawKey: Uint8Array): Promise<CryptoKey> {
  if (!(rawKey instanceof Uint8Array) || rawKey.byteLength !== KEY_BYTES) {
    throw new Error("TOTP encryption key must be exactly 32 bytes");
  }
  const copy = new Uint8Array(KEY_BYTES);
  copy.set(rawKey);
  return crypto.subtle.importKey("raw", copy.buffer, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** Persist only this versioned ciphertext; the plaintext secret is never returned in storage form. */
export async function encryptTotpSecret(ownerId: string, secret: string, key: CryptoKey): Promise<string> {
  additionalData(ownerId);
  if (typeof secret !== "string" || !BASE32_SECRET.test(secret)) throw new Error("Invalid TOTP secret");
  if (!key || key.type !== "secret" || key.algorithm.name !== "AES-GCM" || !key.usages.includes("encrypt")) {
    throw new Error("Invalid TOTP encryption key");
  }
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(ownerId), tagLength: 128 },
    key,
    encoder.encode(secret),
  );
  return VERSION + "." + encodeBase64Url(iv) + "." + encodeBase64Url(new Uint8Array(ciphertext));
}

/** Decryption fails closed for malformed, tampered, wrong-key or wrong-owner ciphertext. */
export async function decryptTotpSecret(ownerId: string, envelope: string, key: CryptoKey): Promise<string> {
  const aad = additionalData(ownerId);
  if (typeof envelope !== "string" || envelope.length > 1024) throw new Error("Invalid encrypted TOTP secret");
  const parts = envelope.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) throw new Error("Invalid encrypted TOTP secret");
  const iv = decodeBase64Url(parts[1]);
  const ciphertext = decodeBase64Url(parts[2]);
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16 || ciphertext.byteLength > 256) {
    throw new Error("Invalid encrypted TOTP secret");
  }
  if (!key || key.type !== "secret" || key.algorithm.name !== "AES-GCM" || !key.usages.includes("decrypt")) {
    throw new Error("Invalid TOTP encryption key");
  }
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      key,
      ciphertext,
    );
  } catch {
    throw new Error("TOTP secret authentication failed");
  }
  const secret = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  if (!BASE32_SECRET.test(secret)) throw new Error("Invalid decrypted TOTP secret");
  return secret;
}
