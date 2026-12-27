import { readCookie } from "./owner-session.js";

const SESSION_COOKIE = "__Host-riri6_session";
const CSRF_LABEL = "riri6-owner-csrf:";

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

export async function createSessionCsrfToken(env, cookieHeader) {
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
    "HMAC", key, new TextEncoder().encode(CSRF_LABEL + token)
  ));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

export async function verifySessionCsrfToken(env, cookieHeader, suppliedToken) {
  const expectedToken = await createSessionCsrfToken(env, cookieHeader);
  return expectedToken !== null && constantTimeEqual(expectedToken, suppliedToken);
}
