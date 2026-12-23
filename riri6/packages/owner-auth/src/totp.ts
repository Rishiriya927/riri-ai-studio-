/**
 * RFC 6238 TOTP primitives for authenticator-app MFA.
 * Secrets must be encrypted at rest by the caller. A matching counter must be
 * atomically claimed in persistent storage to prevent code replay.
 */
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;
const encoder = new TextEncoder();

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0, value = 0, output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(secret: string): Uint8Array {
  const normalized = secret.toUpperCase().replace(/=+$/g, "").replace(/\s/g, "");
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) throw new Error("Invalid TOTP secret");
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const char of normalized) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function codeForCounter(secret: string, counter: number): Promise<string> {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error("Invalid TOTP counter");
  const secretBytes = decodeBase32(secret);
  const keyMaterial = new Uint8Array(secretBytes.byteLength);
  keyMaterial.set(secretBytes);
  const key = await crypto.subtle.importKey("raw", keyMaterial.buffer, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const message = new Uint8Array(8);
  let remaining = counter;
  for (let i = 7; i >= 0; i--) {
    message[i] = remaining & 255;
    remaining = Math.floor(remaining / 256);
  }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const offset = mac[mac.length - 1] & 15;
  const binary = ((mac[offset] & 127) << 24) | ((mac[offset + 1] & 255) << 16) |
    ((mac[offset + 2] & 255) << 8) | (mac[offset + 3] & 255);
  return String(binary % (10 ** DIGITS)).padStart(DIGITS, "0");
}

export interface TotpCounterRepository {
  /** Atomically persist the counter only if it is greater than the last used counter. */
  consumeCounter(ownerId: string, counter: number): Promise<boolean>;
}

export interface TotpVerification {
  ok: boolean;
  counter?: number;
}

/** Generate a 160-bit Base32 secret. Encrypt it before persistent storage. */
export function generateTotpSecret(): string {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random generator unavailable");
  const bytes = new Uint8Array(20);
  globalThis.crypto.getRandomValues(bytes);
  return encodeBase32(bytes);
}

/** RFC 6238 / Google Authenticator compatible provisioning URI. */
export function createTotpProvisioningUri(secret: string, account: string, issuer = "RiRi AI"): string {
  decodeBase32(secret);
  if (!account.trim() || !issuer.trim()) throw new Error("TOTP account and issuer are required");
  const label = encodeURIComponent(issuer) + ":" + encodeURIComponent(account);
  const query = new URLSearchParams({ secret, issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_SECONDS) });
  return "otpauth://totp/" + label + "?" + query.toString();
}

/** Verify a 6-digit code in a +/-1 time-step window and atomically prevent replay. */
export async function verifyTotp(
  ownerId: string,
  secret: string,
  suppliedCode: string,
  repository: TotpCounterRepository,
  nowMs = Date.now(),
): Promise<TotpVerification> {
  if (!ownerId.trim() || !/^\d{6}$/.test(suppliedCode) || !Number.isFinite(nowMs) || nowMs < 0) return { ok: false };
  const current = Math.floor(nowMs / 1000 / STEP_SECONDS);
  for (const counter of [current + 1, current, current - 1]) {
    if (counter < 0) continue;
    const expected = await codeForCounter(secret, counter);
    if (constantTimeEqual(expected, suppliedCode)) {
      const consumed = await repository.consumeCounter(ownerId, counter);
      return consumed ? { ok: true, counter } : { ok: false };
    }
  }
  return { ok: false };
}

/** Test/support helper; production login should call verifyTotp, not trust client counters. */
export async function generateTotpCode(secret: string, nowMs = Date.now()): Promise<string> {
  if (!Number.isFinite(nowMs) || nowMs < 0) throw new Error("Invalid TOTP timestamp");
  return codeForCounter(secret, Math.floor(nowMs / 1000 / STEP_SECONDS));
}
