import { verifyPassword } from "./password.js";
import { bootstrapFirstOwner } from "./first-owner-bootstrap.js";
import { createMfaChallenge, verifyMfaChallenge } from "./mfa-challenge.js";
import { startTotpEnrollment, confirmTotpEnrollment } from "./mfa-enrollment.js";
import { readBoundedJsonRequest } from "../http/body.js";
import {
  createOwnerSession,
  getOwnerSession,
  revokeOwnerSession,
  readCookie
} from "./owner-session.js";

const MAX_BODY_BYTES = 2 * 1024;
const SESSION_COOKIE = "__Host-riri6_session";

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

async function csrfTokenForSession(env, cookieHeader) {
  const token = readCookie(cookieHeader, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      typeof env?.OWNER_RATE_LIMIT_KEY !== "string" ||
      new TextEncoder().encode(env.OWNER_RATE_LIMIT_KEY).byteLength < 32) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.OWNER_RATE_LIMIT_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode("riri6-owner-csrf:" + token)
  ));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function allowedOrigin(request, env) {
  const configured = typeof env?.RIRI6_APP_ORIGIN === "string" ? env.RIRI6_APP_ORIGIN : "";
  let expected;
  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:" || parsed.origin !== configured) return false;
    expected = parsed.origin;
  } catch {
    return false;
  }

  const origin = request.headers.get("Origin");
  const referer = request.headers.get("Referer");
  if (!origin && !referer) return false;
  if (origin && origin !== expected) return false;
  if (referer) {
    try {
      if (new URL(referer).origin !== expected) return false;
    } catch {
      return false;
    }
  }
  return true;
}


async function limiterObject(env, ownerId) {
  if (!env.OWNER_LOGIN_LIMITER || typeof env.OWNER_RATE_LIMIT_KEY !== "string" ||
      new TextEncoder().encode(env.OWNER_RATE_LIMIT_KEY).byteLength < 32) {
    throw new Error("login_limiter_unavailable");
  }
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.OWNER_RATE_LIMIT_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", keyMaterial, new TextEncoder().encode(ownerId));
  const opaqueKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const id = env.OWNER_LOGIN_LIMITER.idFromName(opaqueKey);
  return { stub: env.OWNER_LOGIN_LIMITER.get(id), opaqueKey };
}

async function ownerCredentialHash(env, ownerId) {
  // The one-time owner bootstrap is the sole credential source. A missing row,
  // malformed row, or D1 error must fail closed; environment-secret fallback
  // would bypass the bootstrap state and weaken the owner approval boundary.
  try {
    const row = await env.RIRI6_DB.prepare(
      "SELECT owner_id, credential_hash FROM owner_credentials WHERE owner_id = ?1 AND enabled = 1 LIMIT 1"
    ).bind(ownerId).first();
    if (!row || row.owner_id !== ownerId || typeof row.credential_hash !== "string") return null;
    return row.credential_hash;
  } catch {
    return null;
  }
}

async function rateLimit(env, ownerId, action) {
  const { stub, opaqueKey } = await limiterObject(env, ownerId);
  const response = await stub.fetch("https://login-limiter.internal/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: "account:" + opaqueKey, action })
  });
  if (!response.ok) throw new Error("login_limiter_unavailable");
  const result = await response.json();
  if (result?.ok !== true || typeof result.allowed !== "boolean") throw new Error("login_limiter_unavailable");
  return result;
}

// Handles owner auth endpoints. The canonical owner credential is read only from D1.
export async function handleOwnerAuth(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (!["/api/auth/bootstrap", "/api/auth/login", "/api/auth/mfa/enroll", "/api/auth/mfa/enroll/verify", "/api/auth/mfa/verify", "/api/auth/session", "/api/auth/logout"].includes(path)) {
    return json({ ok: false, error: "not_found" }, 404);
  }
  if (!env?.RIRI6_DB) return json({ ok: false, error: "auth_unavailable" }, 503);

  // Apply the same exact Origin/Referer check to read-only session inspection;
  // GET endpoints can still leak authentication state and must be CSRF-safe.
  if (!allowedOrigin(request, env)) return json({ ok: false, error: "origin_not_allowed" }, 403);

  if (path === "/api/auth/session" && method === "GET") {
    try {
      const session = await getOwnerSession(env, request.headers.get("Cookie"), { cookieName: SESSION_COOKIE });
      if (!session || session.owner_id !== env.OWNER_ID) return json({ ok: false, authenticated: false }, 401);
      const csrfToken = await csrfTokenForSession(env, request.headers.get("Cookie"));
      if (!csrfToken) return json({ ok: false, error: "csrf_unavailable" }, 503);
      return json({
        ok: true,
        authenticated: true,
        ownerId: session.owner_id,
        expiresAt: new Date(session.expires_at).toISOString(),
        mfaVerified: session.mfa_verified === 1,
        csrfToken
      });
    } catch {
      return json({ ok: false, error: "auth_temporarily_unavailable" }, 503);
    }
  }

  if (!allowedOrigin(request, env)) return json({ ok: false, error: "origin_not_allowed" }, 403);

  if (path === "/api/auth/bootstrap" && method === "POST") {
    if (env.OWNER_BOOTSTRAP_ENABLED !== "true" || typeof env.OWNER_BOOTSTRAP_TOKEN !== "string") {
      return json({ ok: false, error: "bootstrap_unavailable" }, 404);
    }
    const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
    if (!body || typeof body.bootstrapToken !== "string" || typeof body.password !== "string" ||
        Object.keys(body).some(key => key !== "bootstrapToken" && key !== "password")) {
      return json({ ok: false, error: "invalid_request" }, 400);
    }
    try {
      const completed = await bootstrapFirstOwner(env, body);
      return completed
        ? json({ ok: true, bootstrapCompleted: true, nextStep: "enroll_mfa" }, 201)
        : json({ ok: false, error: "bootstrap_rejected_or_already_completed" }, 409);
    } catch {
      return json({ ok: false, error: "bootstrap_temporarily_unavailable" }, 503);
    }
  }

  if (path === "/api/auth/login" && method === "POST") {
    if (!env.OWNER_ID || !env.OWNER_RATE_LIMIT_KEY || !env.RIRI6_APP_ORIGIN) {
      return json({ ok: false, error: "auth_not_configured" }, 503);
    }
    const credentialHash = await ownerCredentialHash(env, env.OWNER_ID);
    if (!credentialHash) return json({ ok: false, error: "auth_not_configured" }, 503);
    const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
    if (!body || typeof body.password !== "string" || body.password.length > 1024) {
      return json({ ok: false, error: "invalid_request" }, 400);
    }

    let gate;
    try {
      gate = await rateLimit(env, env.OWNER_ID, "check");
    } catch {
      return json({ ok: false, error: "login_temporarily_unavailable" }, 503);
    }
    if (!gate.allowed) return json({ ok: false, error: "login_temporarily_locked" }, 429, {
      "Retry-After": String(Math.max(1, Math.ceil((gate.retryAfterMs ?? 0) / 1000)))
    });

    const valid = await verifyPassword(body.password, credentialHash);
    if (!valid) {
      try {
        await rateLimit(env, env.OWNER_ID, "failure");
      } catch {
        return json({ ok: false, error: "login_temporarily_unavailable" }, 503);
      }
      return json({ ok: false, error: "invalid_credentials" }, 401);
    }

    // A verified password clears prior failures before the independent MFA step.
    // If the shared limiter cannot persist the reset, fail closed.
    try {
      await rateLimit(env, env.OWNER_ID, "success");
    } catch {
      return json({ ok: false, error: "login_temporarily_unavailable" }, 503);
    }

    try {
      const credential = await env.RIRI6_DB.prepare(
        "SELECT owner_id FROM owner_totp_credentials WHERE owner_id = ?1 AND mfa_enabled = 1 LIMIT 1"
      ).bind(env.OWNER_ID).first();
      if (!credential || typeof (env.OWNER_TOTP_ENCRYPTION_KEY ?? env.TOTP_ENCRYPTION_KEY) !== "string") {
        return json({ ok: false, error: "mfa_not_configured" }, 503);
      }
      const challenge = await createMfaChallenge(env, env.OWNER_ID);
      return json({ ok: true, mfaRequired: true, ...challenge }, 200);
    } catch {
      return json({ ok: false, error: "mfa_temporarily_unavailable" }, 503);
    }
  }

  if (path === "/api/auth/mfa/enroll" && method === "POST") {
    if (!env.OWNER_ID || !env.OWNER_RATE_LIMIT_KEY ||
        typeof (env.OWNER_TOTP_ENCRYPTION_KEY ?? env.TOTP_ENCRYPTION_KEY) !== "string") {
      return json({ ok: false, error: "mfa_enrollment_not_configured" }, 503);
    }
    const credentialHash = await ownerCredentialHash(env, env.OWNER_ID);
    if (!credentialHash) return json({ ok: false, error: "mfa_enrollment_not_configured" }, 503);
    const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
    if (!body || typeof body.password !== "string" || body.password.length > 1024) {
      return json({ ok: false, error: "invalid_request" }, 400);
    }
    let gate;
    try {
      gate = await rateLimit(env, env.OWNER_ID, "check");
    } catch {
      return json({ ok: false, error: "login_temporarily_unavailable" }, 503);
    }
    if (!gate.allowed) return json({ ok: false, error: "login_temporarily_locked" }, 429, {
      "Retry-After": String(Math.max(1, Math.ceil((gate.retryAfterMs ?? 0) / 1000)))
    });
    if (!await verifyPassword(body.password, credentialHash)) {
      try { await rateLimit(env, env.OWNER_ID, "failure"); }
      catch { return json({ ok: false, error: "login_temporarily_unavailable" }, 503); }
      return json({ ok: false, error: "invalid_credentials" }, 401);
    }
    try {
      await rateLimit(env, env.OWNER_ID, "success");
      const enrollment = await startTotpEnrollment(env, env.OWNER_ID);
      return json({ ok: true, mfaEnrollmentRequired: true, ...enrollment });
    } catch {
      return json({ ok: false, error: "mfa_enrollment_unavailable" }, 503);
    }
  }

  if (path === "/api/auth/mfa/enroll/verify" && method === "POST") {
    const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
    if (!body || typeof body.challengeId !== "string" || typeof body.code !== "string") {
      return json({ ok: false, error: "invalid_request" }, 400);
    }
    try {
      const enabled = await confirmTotpEnrollment(env, env.OWNER_ID, body.challengeId, body.code);
      if (!enabled) return json({ ok: false, error: "invalid_or_expired_mfa_enrollment" }, 401);
      return json({ ok: true, mfaEnabled: true });
    } catch {
      return json({ ok: false, error: "mfa_enrollment_unavailable" }, 503);
    }
  }

  if (path === "/api/auth/mfa/verify" && method === "POST") {
    const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
    if (!body || typeof body.challengeId !== "string" || typeof body.code !== "string") {
      return json({ ok: false, error: "invalid_request" }, 400);
    }
    try {
      const verified = await verifyMfaChallenge(env, env.OWNER_ID, body.challengeId, body.code);
      if (!verified) return json({ ok: false, error: "invalid_or_expired_mfa_challenge" }, 401);
      const session = await createOwnerSession(env, env.OWNER_ID, { cookieName: SESSION_COOKIE, mfaVerified: true });
      return json({ ok: true, mfaVerified: true, sessionIssued: true }, 200, { "Set-Cookie": session.cookie });
    } catch {
      return json({ ok: false, error: "mfa_temporarily_unavailable" }, 503);
    }
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const expectedCsrf = await csrfTokenForSession(env, request.headers.get("Cookie"));
    const suppliedCsrf = request.headers.get("X-CSRF-Token");
    if (!expectedCsrf || !constantTimeEqual(expectedCsrf, suppliedCsrf)) {
      return json({ ok: false, error: "csrf_validation_failed" }, 403);
    }
    const result = await revokeOwnerSession(env, request.headers.get("Cookie"), { cookieName: SESSION_COOKIE });
    return json({ ok: true, revoked: result.revoked }, 200, { "Set-Cookie": result.cookie });
  }

  return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: path.endsWith("/session") ? "GET" : "POST" });
}
