import { verifyPassword } from "./password.js";
import {
  createOwnerSession,
  getOwnerSession,
  revokeOwnerSession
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

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  return typeof origin === "string" && origin === env.RIRI6_APP_ORIGIN;
}

async function readLoginBody(request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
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

// Handles only the owner auth endpoints. Configure OWNER_ID, OWNER_PASSWORD_HASH,
// OWNER_RATE_LIMIT_KEY and RIRI6_APP_ORIGIN as preview-only secrets/vars before use.
export async function handleOwnerAuth(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (!["/api/auth/login", "/api/auth/session", "/api/auth/logout"].includes(path)) {
    return json({ ok: false, error: "not_found" }, 404);
  }
  if (!env?.RIRI6_DB) return json({ ok: false, error: "auth_unavailable" }, 503);

  if (path === "/api/auth/session" && method === "GET") {
    const session = await getOwnerSession(env, request.headers.get("Cookie"), { cookieName: SESSION_COOKIE });
    if (!session || session.owner_id !== env.OWNER_ID) return json({ ok: false, authenticated: false }, 401);
    return json({
      ok: true,
      authenticated: true,
      ownerId: session.owner_id,
      expiresAt: session.expires_at,
      mfaVerified: session.mfa_verified === 1
    });
  }

  if (!allowedOrigin(request, env)) return json({ ok: false, error: "origin_not_allowed" }, 403);

  if (path === "/api/auth/login" && method === "POST") {
    if (!env.OWNER_ID || !env.OWNER_PASSWORD_HASH || !env.OWNER_RATE_LIMIT_KEY || !env.RIRI6_APP_ORIGIN) {
      return json({ ok: false, error: "auth_not_configured" }, 503);
    }
    const body = await readLoginBody(request);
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

    const valid = await verifyPassword(body.password, env.OWNER_PASSWORD_HASH);
    if (!valid) {
      try {
        await rateLimit(env, env.OWNER_ID, "failure");
      } catch {
        return json({ ok: false, error: "login_temporarily_unavailable" }, 503);
      }
      return json({ ok: false, error: "invalid_credentials" }, 401);
    }

    try {
      await rateLimit(env, env.OWNER_ID, "success");
      const session = await createOwnerSession(env, env.OWNER_ID, { cookieName: SESSION_COOKIE, sameSite: "None" });
      return json({ ok: true, authenticated: true, expiresAt: session.expiresAt }, 200, {
        "Set-Cookie": session.cookie
      });
    } catch {
      return json({ ok: false, error: "login_temporarily_unavailable" }, 503);
    }
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const result = await revokeOwnerSession(env, request.headers.get("Cookie"), { cookieName: SESSION_COOKIE });
    return json({ ok: true, revoked: result.revoked }, 200, { "Set-Cookie": result.cookie });
  }

  return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: path.endsWith("/session") ? "GET" : "POST" });
}
