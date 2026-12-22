// Owner session primitives for the isolated RiRi 6.0 preview Worker.
// These helpers do not implement login or password verification.
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_SESSION_HOURS = 24;

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function readCookie(cookieHeader, name) {
  if (typeof cookieHeader !== "string" || typeof name !== "string" || !name) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim() || null;
    }
  }
  return null;
}

export function serializeSessionCookie(token, options = {}) {
  const name = options.name ?? "__Host-riri6_session";
  const maxAge = Number.isInteger(options.maxAge) && options.maxAge >= 0 ? options.maxAge : 86400;
  const sameSite = options.sameSite ?? "Strict";
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new TypeError("invalid_cookie_name");
  if (!["Strict", "Lax", "None"].includes(sameSite)) throw new TypeError("invalid_same_site");
  if (token !== null && token !== undefined && !TOKEN_PATTERN.test(token)) throw new TypeError("invalid_session_token");
  const value = token ? token : "";
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${token ? maxAge : 0}`;
}

export async function createOwnerSession(env, ownerId, options = {}) {
  if (typeof ownerId !== "string" || !ownerId.trim()) {
    throw new TypeError("invalid_owner_id");
  }
  const hours = Number.isInteger(options.sessionHours) ? options.sessionHours : DEFAULT_SESSION_HOURS;
  if (hours < 1 || hours > 24 * 30) throw new RangeError("invalid_session_duration");

  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  const token = base64Url(bytes);
  const tokenDigest = await sha256Hex(token);
  const sessionId = crypto.randomUUID();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + hours * 60 * 60 * 1000);

  await env.RIRI6_DB.prepare(
    "INSERT INTO owner_sessions (id, owner_id, token_digest, created_at, expires_at, mfa_verified) VALUES (?1, ?2, ?3, ?4, ?5, 0)"
  ).bind(sessionId, ownerId, tokenDigest, createdAt.toISOString(), expiresAt.toISOString()).run();

  return {
    sessionId,
    token,
    tokenDigest,
    expiresAt: expiresAt.toISOString(),
    cookie: serializeSessionCookie(token, {
      name: options.cookieName,
      sameSite: options.sameSite,
      maxAge: hours * 60 * 60
    })
  };
}

export async function getOwnerSession(env, cookieHeader, options = {}) {
  const cookieName = options.cookieName ?? "__Host-riri6_session";
  const token = readCookie(cookieHeader, cookieName);
  if (!token || !TOKEN_PATTERN.test(token)) return null;

  const tokenDigest = await sha256Hex(token);
  const now = (options.now instanceof Date ? options.now : new Date()).toISOString();
  return env.RIRI6_DB.prepare(
    "SELECT id, owner_id, expires_at, mfa_verified FROM owner_sessions WHERE token_digest = ?1 AND revoked_at IS NULL AND expires_at > ?2 LIMIT 1"
  ).bind(tokenDigest, now).first();
}

export async function revokeOwnerSession(env, cookieHeader, options = {}) {
  const cookieName = options.cookieName ?? "__Host-riri6_session";
  const token = readCookie(cookieHeader, cookieName);
  if (!token || !TOKEN_PATTERN.test(token)) {
    return { revoked: false, cookie: serializeSessionCookie(null, { name: cookieName }) };
  }
  const tokenDigest = await sha256Hex(token);
  const now = new Date().toISOString();
  const result = await env.RIRI6_DB.prepare(
    "UPDATE owner_sessions SET revoked_at = ?1 WHERE token_digest = ?2 AND revoked_at IS NULL"
  ).bind(now, tokenDigest).run();
  return {
    revoked: Number(result?.meta?.changes ?? result?.changes ?? 0) > 0,
    cookie: serializeSessionCookie(null, { name: cookieName })
  };
}
