// Opaque server-side owner sessions for RiRi 6.0 preview.
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_SESSION_HOURS = 24;
const MAX_SESSION_HOURS = 12 * 30;
const COOKIE_NAME = "__Host-riri6_session";

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function readCookie(cookieHeader, name = COOKIE_NAME) {
  if (typeof cookieHeader !== "string" || typeof name !== "string" || !name) return null;
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || null;
  }
  return null;
}

export function serializeSessionCookie(token, options = {}) {
  const name = options.name ?? COOKIE_NAME;
  const maxAge = Number.isInteger(options.maxAge) && options.maxAge >= 0 ? options.maxAge : 86400;
  if (name !== COOKIE_NAME) throw new TypeError("invalid_cookie_name");
  if (options.sameSite != null && options.sameSite !== "Strict") throw new TypeError("invalid_same_site");
  if (token != null && (typeof token !== "string" || !TOKEN_PATTERN.test(token))) {
    throw new TypeError("invalid_session_token");
  }
  return `${name}=${token || ""}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? maxAge : 0}`;
}

export async function createOwnerSession(env, ownerId, options = {}) {
  if (!env?.RIRI6_DB) throw new TypeError("session_store_unavailable");
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("invalid_owner_id");
  if (options.mfaVerified !== true) throw new TypeError("mfa_verification_required");
  const hours = Number.isInteger(options.sessionHours) ? options.sessionHours : DEFAULT_SESSION_HOURS;
  if (hours < 1 || hours > MAX_SESSION_HOURS) throw new RangeError("invalid_session_duration");

  const token = base64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
  const tokenDigest = await sha256Hex(token);
  const sessionId = crypto.randomUUID();
  const createdAtMs = Date.now();
  const expiresAtMs = createdAtMs + hours * 3600000;
  const inserted = await env.RIRI6_DB.prepare(
    "INSERT INTO owner_sessions (id, owner_id, token_digest, created_at, expires_at, mfa_verified) VALUES (?1, ?2, ?3, ?4, ?5, 1)"
  ).bind(sessionId, ownerId, tokenDigest, createdAtMs, expiresAtMs).run();
  if (Number(inserted?.meta?.changes ?? inserted?.changes ?? 0) !== 1) {
    throw new Error("session_persistence_failed");
  }
  return {
    sessionId,
    token,
    tokenDigest,
    expiresAt: new Date(expiresAtMs).toISOString(),
    cookie: serializeSessionCookie(token, { maxAge: hours * 3600 })
  };
}

export async function getOwnerSession(env, cookieHeader, options = {}) {
  if (!env?.RIRI6_DB) throw new TypeError("session_store_unavailable");
  const token = readCookie(cookieHeader, options.cookieName ?? COOKIE_NAME);
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const tokenDigest = await sha256Hex(token);
  const now = (options.now instanceof Date ? options.now : new Date()).getTime();
  return env.RIRI6_DB.prepare(
    "SELECT id, owner_id, expires_at, mfa_verified FROM owner_sessions WHERE token_digest = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND mfa_verified = 1 LIMIT 1"
  ).bind(tokenDigest, now).first();
}

export async function revokeOwnerSession(env, cookieHeader, options = {}) {
  if (!env?.RIRI6_DB) throw new TypeError("session_store_unavailable");
  const cookieName = options.cookieName ?? COOKIE_NAME;
  const token = readCookie(cookieHeader, cookieName);
  if (!token || !TOKEN_PATTERN.test(token)) {
    return { revoked: false, cookie: serializeSessionCookie(null) };
  }
  const tokenDigest = await sha256Hex(token);
  const now = options.now instanceof Date ? options.now.getTime() : Date.now();
  const result = await env.RIRI6_DB.prepare(
    "UPDATE owner_sessions SET revoked_at = ?1 WHERE token_digest = ?2 AND revoked_at IS NULL AND expires_at > ?1"
  ).bind(now, tokenDigest).run();
  return {
    revoked: Number(result?.meta?.changes ?? result?.changes ?? 0) > 0,
    cookie: serializeSessionCookie(null)
  };
}
