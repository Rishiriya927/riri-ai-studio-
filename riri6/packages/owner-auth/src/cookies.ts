const SESSION_COOKIE = "__Host-riri_owner_session";
const CSRF_COOKIE = "__Host-riri_csrf";

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  const matches = header.split(";").map(part => part.trim()).filter(part => part.startsWith(name + "="));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(name.length + 1);
  return value && value.length <= 512 ? value : null;
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  if (!/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds <= 0 || maxAgeSeconds > 86400) {
    throw new Error("Invalid owner session cookie parameters");
  }
  return SESSION_COOKIE + "=" + token + "; Path=/; Max-Age=" + maxAgeSeconds + "; Secure; HttpOnly; SameSite=Strict";
}

export function clearSessionCookie(): string {
  return SESSION_COOKIE + "=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict";
}

/** CSRF cookie is intentionally readable by same-origin JS; session cookie remains HttpOnly. */
export function csrfCookie(token: string, maxAgeSeconds: number): string {
  if (!/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds <= 0 || maxAgeSeconds > 86400) {
    throw new Error("Invalid CSRF cookie parameters");
  }
  return CSRF_COOKIE + "=" + token + "; Path=/; Max-Age=" + maxAgeSeconds + "; Secure; SameSite=Strict";
}

export function clearCsrfCookie(): string {
  return CSRF_COOKIE + "=; Path=/; Max-Age=0; Secure; SameSite=Strict";
}

export function generateCsrfToken(): string {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random generator unavailable");
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Enforce exact configured origin for browser requests; unsafe methods also require double-submit CSRF. */
export function validateBrowserRequest(request: Request, allowedOrigin: string): boolean {
  let expected: URL;
  try { expected = new URL(allowedOrigin); } catch { return false; }
  if (expected.origin !== allowedOrigin || (expected.protocol !== "https:" && expected.hostname !== "localhost")) return false;

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");
  let sourceOrigin: string | null = null;
  if (originHeader) {
    try { sourceOrigin = new URL(originHeader).origin; } catch { return false; }
    if (sourceOrigin !== expected.origin) return false;
  } else if (refererHeader) {
    try { sourceOrigin = new URL(refererHeader).origin; } catch { return false; }
    if (sourceOrigin !== expected.origin) return false;
  }

  const unsafe = !new Set(["GET", "HEAD", "OPTIONS"]).has(request.method.toUpperCase());
  if (!unsafe) return true;
  if (!sourceOrigin) return false;
  const cookie = cookieValue(request, CSRF_COOKIE);
  const header = request.headers.get("x-csrf-token") ?? "";
  return Boolean(cookie && /^[a-f0-9]{64}$/.test(cookie) && /^[a-f0-9]{64}$/.test(header) && constantTimeEqual(cookie, header));
}

export function readSessionCookie(request: Request): string | null {
  const token = cookieValue(request, SESSION_COOKIE);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}
