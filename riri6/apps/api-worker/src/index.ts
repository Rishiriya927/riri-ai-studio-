import { createApprovalRequestFingerprint } from "../../../packages/approval-policy/src/request-fingerprint";
import { executeApprovedAction } from "../../../packages/approval-policy/src/execution-gate";
import { estimateElevenLabsSpeechCost, synthesizeElevenLabsSpeech } from "../../../packages/provider-gateway/src/elevenlabs-tts";
import { D1OwnerSessionRepository } from "../../../packages/owner-auth/src/d1-session-repository";
import { validateOwnerSession } from "../../../packages/owner-auth/src/session";
import { readSessionCookie, validateBrowserRequest } from "../../../packages/owner-auth/src/cookies";
import { D1OwnerPermissionGrantRepository } from "../../../packages/owner-auth/src/d1-owner-permission-grant-repository";
import { D1OwnerCredentialVerifier, D1OwnerLoginRateLimiter } from "../../../packages/owner-auth/src/d1-owner-auth-repositories";
import { bootstrapFirstOwner } from "../../../packages/owner-auth/src/first-owner-bootstrap";
import { D1OwnerMfaChallengeRepository } from "../../../packages/owner-auth/src/d1-owner-auth-repositories";
import { D1OwnerTotpSecretRepository } from "../../../packages/owner-auth/src/d1-owner-totp-secret-repository";
import { D1TotpEnrollmentCounterRepository } from "../../../packages/owner-auth/src/d1-totp-counter-repository";
import { beginOwnerMfaEnrollment, completeOwnerMfaEnrollment } from "../../../packages/owner-auth/src/owner-mfa-enrollment";
import { D1OwnerMfaVerifier } from "../../../packages/owner-auth/src/d1-owner-mfa-verifier";
import { beginOwnerLogin, completeOwnerLogin } from "../../../packages/owner-auth/src/verified-session-issuer";
import { importTotpEncryptionKey } from "../../../packages/owner-auth/src/totp-secret-vault";
import { sessionCookie, csrfCookie, clearSessionCookie, clearCsrfCookie, generateCsrfToken } from "../../../packages/owner-auth/src/cookies";
import { isAuthorized, type Permission } from "../../../packages/owner-auth/src/permissions";
import { createDefaultAgentRegistry } from "../../../packages/master-director/src/registry";
import { runAgent } from "../../../packages/agent-core/src/index";
import { D1TaskQueue } from "../../../packages/task-queue/src/d1-task-queue";
import { runProjectQueueBatch } from "../../../packages/task-queue/src/worker";
import { createProjectProviderRuntime } from "../../../packages/provider-gateway/src/project-registry";

const registeredAgents = createDefaultAgentRegistry().list();
const agentDisplayNames: Record<string, string> = {
  "project-planner": "Project Planner",
  "github-developer": "GitHub Developer",
  "cloudflare-devops": "Cloudflare DevOps",
};

export interface Env {
  RIRI_DB?: D1Database;
  RIRI_MEDIA?: R2Bucket;
  ELEVENLABS_API_KEY?: string;
  /** Project-scoped read-only provider credentials; values are configured as Worker secrets. */
  RIRI6_GITHUB_READ_TOKEN?: string;
  RIRI6_CLOUDFLARE_READ_TOKEN?: string;
  RIRI6_CLOUDFLARE_ACCOUNT_ID?: string;
  BANKSAATHI_GITHUB_READ_TOKEN?: string;
  /** Owner-configured conservative estimate in minor currency units per 1,000 characters. */
  ELEVENLABS_COST_PER_1000_CHARS_MINOR?: string;
  ELEVENLABS_BILLING_CURRENCY?: string;
  GOOGLE_CLOUD_PROJECT_ID?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
  ENVIRONMENT?: string;
  ALLOWED_ORIGIN?: string;
  /** Base64url-encoded 32-byte AES-256-GCM key; server-only Cloudflare secret. */
  OWNER_TOTP_ENCRYPTION_KEY?: string;
  /** One-time staging bootstrap secret; remove after successful first-owner setup. */
  OWNER_BOOTSTRAP_TOKEN?: string;
  /** Fixed server-side owner identity for one-time staging bootstrap. */
  OWNER_BOOTSTRAP_OWNER_ID?: string;
}


function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
}

function utf8Base64Url(value: string): string {
  return base64Url(new TextEncoder().encode(value));
}

async function googleAccessToken(env: Env): Promise<string | null> {
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? "";
  const pem = (env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? "").replace(/\\n/g, "\n");
  if (!email || !pem || !env.GOOGLE_CLOUD_PROJECT_ID) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = utf8Base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = utf8Base64Url(JSON.stringify({
    iss: email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + claims;
  const keyBytes = Uint8Array.from(atob(pem.replaceAll("-----BEGIN PRIVATE KEY-----", "").replaceAll("-----END PRIVATE KEY-----", "").replaceAll("\n", "").replaceAll("\r", "").replaceAll(" ", "")), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", keyBytes.buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const assertion = unsigned + "." + base64Url(signature);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  if (!response.ok) return null;
  const data = await response.json() as { access_token?: string };
  return data.access_token ?? null;
}

type JsonRecord = Record<string, unknown>;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data: JsonRecord, status = 200, origin?: string): Response {
  const headers = new Headers(JSON_HEADERS);
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-credentials", "true");
    headers.set("vary", "Origin");
    headers.set("access-control-allow-headers", "authorization, content-type, x-csrf-token");
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

interface AuthorizedPrincipal {
  ownerId: string;
  authMethod: "session";
  mfaVerified: true;
  permissions: readonly string[];
}

function requiredPermission(request: Request): Permission | null {
  const path = new URL(request.url).pathname;
  const method = request.method;
  if (path === "/api/media") return method === "GET" ? "media:read" : method === "POST" ? "media:write" : null;
  if (/^\/api\/media\/[A-Za-z0-9_-]{1,128}\/content$/.test(path) && method === "GET") return "media:read";
  if (path === "/api/agents" && method === "GET") return "owner:read";
  if (path === "/api/owner/summary" && method === "GET") return "owner:read";
  if (path === "/api/clients") return method === "GET" ? "clients:read" : method === "POST" ? "clients:write" : null;
  if (path === "/api/channels") return method === "GET" ? "channels:read" : method === "POST" ? "channels:write" : null;
  if (path === "/api/audio-voices/catalog" && method === "GET") return "provider:use";
  if (path === "/api/audio-voices/google/catalog" && method === "GET") return "provider:use";
  if (path === "/api/audio-voices") return method === "GET" ? "media:read" : method === "POST" ? "media:write" : null;
  if (path === "/api/audio-generation/approvals/consume" && method === "POST") return "provider:use";
  if (path === "/api/audio-generation/approvals" && method === "POST") return "provider:use";
  if (path === "/api/audio-generation/execute" && method === "POST") return "provider:use";
  if (path === "/api/audio-generation/preflight" && method === "POST") return "provider:use";
  if (path === "/api/movie-timelines") return method === "GET" ? "media:read" : method === "POST" ? "media:write" : null;
  if (path === "/api/story-projects") return method === "GET" ? "owner:read" : method === "POST" ? "owner:write" : null;
  if (path === "/api/projects") return method === "GET" ? "owner:read" : method === "POST" ? "owner:write" : null;
  if (path === "/api/audit-logs" && method === "GET") return "audit:read";
  if (path === "/api/approvals") return method === "GET" ? "owner:read" : method === "POST" ? "owner:write" : null;
  if (/^\/api\/approvals\/[a-f0-9-]{36}\/decision$/i.test(path) && method === "POST") return "approval:decide";
  if (path === "/api/tasks") return method === "GET" ? "tasks:read" : method === "POST" ? "tasks:submit" : null;
  if (/^\/api\/tasks\/[a-f0-9-]{36}\/execute$/i.test(path) && method === "POST") return "tasks:submit";
  return null;
}

async function getAuthorizedPrincipal(request: Request, env: Env): Promise<AuthorizedPrincipal | null> {
  const sessionToken = readSessionCookie(request);
  if (sessionToken) {
    // Cookie-authenticated requests require the configured exact origin and CSRF checks.
    if (!env.ALLOWED_ORIGIN || !validateBrowserRequest(request, env.ALLOWED_ORIGIN)) return null;
    if (!env.RIRI_DB) return null;
    try {
      const session = await validateOwnerSession(
        sessionToken,
        new D1OwnerSessionRepository(env.RIRI_DB),
        Date.now(),
        true
      );
      if (session.mfaVerified !== true) return null;
      const grants = await new D1OwnerPermissionGrantRepository(env.RIRI_DB).listForOwner(session.ownerId);
      return { ownerId: session.ownerId, authMethod: "session", mfaVerified: true, permissions: grants.map(grant => grant.permission) };
    } catch {
      // A supplied but invalid session must never fall back to the legacy bearer token.
      return null;
    }
  }

  return null;
}

async function readJson(request: Request): Promise<JsonRecord | null> {
  const maxBytes = 64 * 1024;
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) return null;
  }
  try {
    const bytes = await readBodyLimited(request, maxBytes);
    if (!bytes) return null;
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
  } catch {
    return null;
  }
}

async function readBodyLimited(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("Upload exceeds size limit");
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function textField(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

function ownerLoginSourceKey(request: Request): string | null {
  // Cloudflare supplies this header at the edge; do not trust X-Forwarded-For.
  const source = request.headers.get("cf-connecting-ip");
  return source && source.length <= 64 && !/[\\r\\n]/.test(source) ? source : null;
}

function validateLoginOrigin(request: Request, env: Env): boolean {
  if (!env.ALLOWED_ORIGIN) return false;
  const origin = request.headers.get("origin");
  if (origin) return origin === env.ALLOWED_ORIGIN;
  const referer = request.headers.get("referer");
  if (!referer) return false;
  try { return new URL(referer).origin === env.ALLOWED_ORIGIN; } catch { return false; }
}

function decodeOwnerTotpKey(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error("Invalid server TOTP key configuration");
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/") + "=";
  const raw = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
  if (raw.byteLength !== 32) throw new Error("Invalid server TOTP key configuration");
  return raw;
}

async function ownerLoginDependencies(env: Env) {
  if (!env.RIRI_DB || !env.OWNER_TOTP_ENCRYPTION_KEY) throw new Error("Owner authentication is not configured");
  const key = await importTotpEncryptionKey(decodeOwnerTotpKey(env.OWNER_TOTP_ENCRYPTION_KEY));
  return {
    credentials: new D1OwnerCredentialVerifier(env.RIRI_DB),
    mfa: new D1OwnerMfaVerifier(env.RIRI_DB, key),
    sessions: new D1OwnerSessionRepository(env.RIRI_DB),
  };
}

async function ownerMfaEnrollmentDependencies(env: Env) {
  if (!env.RIRI_DB || !env.OWNER_TOTP_ENCRYPTION_KEY) throw new Error("Owner MFA enrollment is not configured");
  const encryptionKey = await importTotpEncryptionKey(decodeOwnerTotpKey(env.OWNER_TOTP_ENCRYPTION_KEY));
  return {
    credentials: new D1OwnerCredentialVerifier(env.RIRI_DB),
    secrets: new D1OwnerTotpSecretRepository(env.RIRI_DB),
    challenges: new D1OwnerMfaChallengeRepository(env.RIRI_DB),
    counters: new D1TotpEnrollmentCounterRepository(env.RIRI_DB),
    encryptionKey,
  };
}

function corsOrigin(request: Request, env: Env): string | undefined {
  const origin = request.headers.get("origin");
  if (!origin) return undefined;
  const allowed = new Set([env.ALLOWED_ORIGIN, "http://localhost:5173", "http://127.0.0.1:5173"].filter(Boolean));
  return allowed.has(origin) ? origin : undefined;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = corsOrigin(request, env);

    if (request.method === "OPTIONS") {
      if (request.headers.get("origin") && !origin) return json({ ok: false, error: "Origin not allowed" }, 403);
      return new Response(null, { status: 204, headers: origin ? {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "authorization, content-type, x-csrf-token",
        "access-control-allow-credentials": "true",
        "access-control-max-age": "600",
        "vary": "Origin"
      } : {} });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "riri-6-api", environment: env.ENVIRONMENT ?? "development", mediaStorageConfigured: Boolean(env.RIRI_MEDIA) }, 200, origin);
    }

    if (url.pathname === "/api/auth/bootstrap/first-owner" && request.method === "POST") {
      if (env.ENVIRONMENT !== "staging" || !env.OWNER_BOOTSTRAP_TOKEN ||
          !env.OWNER_BOOTSTRAP_OWNER_ID || !env.RIRI_DB) return json({ ok: false, error: "Not found" }, 404);
      if (!validateLoginOrigin(request, env)) return json({ ok: false, error: "Origin not allowed" }, 403);
      if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
        return json({ ok: false, error: "Content-Type must be application/json" }, 415);
      }
      const sourceKey = ownerLoginSourceKey(request);
      if (!sourceKey) return json({ ok: false, error: "Request source is unavailable" }, 400);
      try {
        if (!await new D1OwnerLoginRateLimiter(env.RIRI_DB).allow(sourceKey)) return json({ ok: false, error: "Bootstrap is unavailable" }, 429);
        const body = await readJson(request);
        const credential = typeof body?.credential === "string" ? body.credential : "";
        const bootstrapToken = typeof body?.bootstrapToken === "string" ? body.bootstrapToken : "";
        const created = await bootstrapFirstOwner(env.RIRI_DB, {
          ownerId: env.OWNER_BOOTSTRAP_OWNER_ID, credential, bootstrapToken,
          expectedBootstrapToken: env.OWNER_BOOTSTRAP_TOKEN,
        });
        if (!created) return json({ ok: false, error: "Bootstrap is unavailable or already completed" }, 409);
        return json({ ok: true, ownerCreated: true, mfaEnrollmentRequired: true }, 201, origin);
      } catch {
        return json({ ok: false, error: "Bootstrap is unavailable" }, 503, origin);
      }
    }

    if ((url.pathname === "/api/auth/mfa/enroll/start" || url.pathname === "/api/auth/mfa/enroll/complete") && request.method === "POST") {
      if (!validateLoginOrigin(request, env)) return json({ ok: false, error: "Origin not allowed" }, 403);
      if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
        return json({ ok: false, error: "Content-Type must be application/json" }, 415);
      }
      const sourceKey = ownerLoginSourceKey(request);
      if (!sourceKey) return json({ ok: false, error: "Request source is unavailable" }, 400);
      const body = await readJson(request);
      const credential = typeof body?.credential === "string" && body.credential.length >= 12 && body.credential.length <= 1024 ? body.credential : null;
      if (!credential) return json({ ok: false, error: "Invalid credentials or MFA response" }, 401);
      try {
        const dependencies = await ownerMfaEnrollmentDependencies(env);
        if (url.pathname === "/api/auth/mfa/enroll/start") {
          const enrollment = await beginOwnerMfaEnrollment({ credential }, { sourceKey }, dependencies);
          if (!enrollment) return json({ ok: false, error: "Invalid credentials or MFA enrollment state" }, 401, origin);
          // The plaintext secret and provisioning URI are disclosed only in this no-store response.
          return json({ ok: true, attemptId: enrollment.attemptId, challengeId: enrollment.challengeId,
            expiresAt: enrollment.expiresAt, secret: enrollment.secret, provisioningUri: enrollment.provisioningUri }, 200, origin);
        }
        const attemptId = textField(body?.attemptId, 64);
        const challengeId = textField(body?.challengeId, 64);
        const code = textField(body?.code, 6);
        if (!attemptId || !challengeId || !code) return json({ ok: false, error: "Invalid credentials or MFA response" }, 401, origin);
        const enabled = await completeOwnerMfaEnrollment({ credential, attemptId, challengeId, code }, { sourceKey }, dependencies);
        if (!enabled) return json({ ok: false, error: "Invalid credentials or MFA response" }, 401, origin);
        return json({ ok: true, mfaEnabled: true }, 200, origin);
      } catch {
        return json({ ok: false, error: "Owner MFA enrollment is unavailable" }, 503, origin);
      }
    }

    if (url.pathname === "/api/auth/login/challenge" && request.method === "POST") {
      if (!validateLoginOrigin(request, env)) return json({ ok: false, error: "Origin not allowed" }, 403);
      if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
        return json({ ok: false, error: "Content-Type must be application/json" }, 415);
      }
      const sourceKey = ownerLoginSourceKey(request);
      if (!sourceKey) return json({ ok: false, error: "Request source is unavailable" }, 400);
      const body = await readJson(request);
      const credential = typeof body?.credential === "string" && body.credential.length >= 12 && body.credential.length <= 1024 ? body.credential : null;
      if (!credential || credential.length < 12) return json({ ok: false, error: "Invalid credentials" }, 401);
      try {
        const dependencies = await ownerLoginDependencies(env);
        const challenge = await beginOwnerLogin({ credential }, { sourceKey }, dependencies);
        if (!challenge) return json({ ok: false, error: "Invalid credentials" }, 401);
        return json({ ok: true, attemptId: challenge.attemptId, challengeId: challenge.challengeId, expiresAt: challenge.expiresAt }, 200, origin);
      } catch {
        return json({ ok: false, error: "Owner authentication is unavailable" }, 503, origin);
      }
    }

    if (url.pathname === "/api/auth/login/complete" && request.method === "POST") {
      if (!validateLoginOrigin(request, env)) return json({ ok: false, error: "Origin not allowed" }, 403);
      if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
        return json({ ok: false, error: "Content-Type must be application/json" }, 415);
      }
      const sourceKey = ownerLoginSourceKey(request);
      if (!sourceKey) return json({ ok: false, error: "Request source is unavailable" }, 400);
      const body = await readJson(request);
      const credential = typeof body?.credential === "string" && body.credential.length >= 12 && body.credential.length <= 1024 ? body.credential : null;
      const attemptId = textField(body?.attemptId, 64);
      const challengeId = textField(body?.challengeId, 64);
      const code = textField(body?.code, 6);
      if (!credential || credential.length < 12 || !attemptId || !challengeId || !code) {
        return json({ ok: false, error: "Invalid credentials or MFA response" }, 401);
      }
      try {
        const dependencies = await ownerLoginDependencies(env);
        const issued = await completeOwnerLogin({ credential, attemptId, challengeId, code }, { sourceKey }, dependencies);
        if (!issued) return json({ ok: false, error: "Invalid credentials or MFA response" }, 401, origin);
        const csrf = generateCsrfToken();
        const response = json({ ok: true, authenticated: true, expiresAt: issued.session.expiresAt }, 200, origin);
        response.headers.append("set-cookie", sessionCookie(issued.token, Math.floor((issued.session.expiresAt - Date.now()) / 1000)));
        response.headers.append("set-cookie", csrfCookie(csrf, Math.floor((issued.session.expiresAt - Date.now()) / 1000)));
        return response;
      } catch {
        return json({ ok: false, error: "Owner authentication is unavailable" }, 503, origin);
      }
    }

    if (!url.pathname.startsWith("/api/")) return json({ ok: false, error: "Not found" }, 404, origin);
    if (request.headers.get("origin") && !origin) return json({ ok: false, error: "Origin not allowed" }, 403);
    const principal = await getAuthorizedPrincipal(request, env);
    if (!principal) return json({ ok: false, error: "Unauthorized" }, 401, origin);
    const required = requiredPermission(request);
    // Unknown route/method combinations are denied by default. Logout is the
    // only session route that intentionally does not require a business permission.
    if (!required && !(url.pathname === "/api/auth/logout" && request.method === "POST")) {
      return json({ ok: false, error: "Route not found" }, 404, origin);
    }
    if (required && !isAuthorized({ subjectId: principal.ownerId, kind: "owner", permissions: principal.permissions, mfaVerified: principal.mfaVerified }, required)) {
      return json({ ok: false, error: "Forbidden: required owner permission is not granted" }, 403, origin);
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      const token = readSessionCookie(request);
      if (!token) return json({ ok: true, authenticated: false }, 200, origin);
      try {
        const sessions = new D1OwnerSessionRepository(env.RIRI_DB!);
        const session = await validateOwnerSession(token, sessions, Date.now(), true);
        await sessions.revoke(session.id, Date.now());
        const response = json({ ok: true, authenticated: false }, 200, origin);
        response.headers.append("set-cookie", clearSessionCookie());
        response.headers.append("set-cookie", clearCsrfCookie());
        return response;
      } catch {
        const response = json({ ok: true, authenticated: false }, 200, origin);
        response.headers.append("set-cookie", clearSessionCookie());
        response.headers.append("set-cookie", clearCsrfCookie());
        return response;
      }
    }

    if (!env.RIRI_DB) return json({ ok: false, error: "Database binding is not configured" }, 503, origin);
    if (request.method === "POST" && url.pathname !== "/api/media") {
      const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (contentType !== "application/json") {
        return json({ ok: false, error: "Content-Type must be application/json" }, 415, origin);
      }
    }

    try {
      const mediaContentMatch = url.pathname.match(/^\/api\/media\/([A-Za-z0-9_-]{1,128})\/content$/);
      if (request.method === "GET" && mediaContentMatch) {
        if (!env.RIRI_MEDIA) return json({ ok: false, error: "Media storage is not configured" }, 503, origin);
        const assetId = mediaContentMatch[1];
        const asset = await env.RIRI_DB!.prepare(
          "SELECT id, object_key, media_type, mime_type, size_bytes, visibility FROM media_assets WHERE id=?"
        ).bind(assetId).first<{ id: string; object_key: string; media_type: string; mime_type: string; size_bytes: number; visibility: string }>();
        if (!asset) return json({ ok: false, error: "Media asset not found" }, 404, origin);
        if (asset.visibility !== "private" && asset.visibility !== "restricted") return json({ ok: false, error: "Media asset is not available" }, 404, origin);
        const object = await env.RIRI_MEDIA.get(asset.object_key);
        if (!object) return json({ ok: false, error: "Media object is missing from storage" }, 404, origin);
        const headers = new Headers({
          "content-type": asset.mime_type,
          "content-length": String(asset.size_bytes),
          "content-disposition": "inline",
          "cache-control": "private, no-store, max-age=0",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox"
        });
        if (origin) { headers.set("access-control-allow-origin", origin); headers.set("vary", "Origin"); }
        return new Response(object.body, { status: 200, headers });
      }

      if (request.method === "GET" && url.pathname === "/api/media") {
        const projectId = textField(url.searchParams.get("projectId"), 128);
        if (projectId) {
          const project = await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{ id: string }>();
          if (!project) return json({ ok: false, error: "Project not found" }, 404, origin);
        }
        const result = projectId
          ? await env.RIRI_DB!.prepare("SELECT id, project_id, media_type, mime_type, size_bytes, checksum_sha256, language, metadata_json, visibility, created_at FROM media_assets WHERE project_id=? ORDER BY created_at DESC LIMIT 100").bind(projectId).all()
          : await env.RIRI_DB!.prepare("SELECT id, project_id, media_type, mime_type, size_bytes, checksum_sha256, language, metadata_json, visibility, created_at FROM media_assets ORDER BY created_at DESC LIMIT 100").all();
        if (!result.success) throw new Error("Media assets could not be loaded");
        return json({ ok: true, assets: result.results ?? [] }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/media") {
        if (!env.RIRI_MEDIA) return json({ ok: false, error: "Media storage is not configured" }, 503, origin);
        const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
        const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "audio/mpeg", "audio/wav", "audio/mp4", "audio/ogg"]);
        if (!allowedTypes.has(contentType)) return json({ ok: false, error: "Unsupported media type" }, 415, origin);
        const declaredLengthHeader = request.headers.get("content-length");
        const maxBytes = 20 * 1024 * 1024;
        if (declaredLengthHeader !== null) {
          const declaredLength = Number(declaredLengthHeader);
          if (!Number.isSafeInteger(declaredLength) || declaredLength <= 0 || declaredLength > maxBytes) {
            return json({ ok: false, error: "A file up to 20 MB is required" }, 413, origin);
          }
        }
        const bytes = await readBodyLimited(request, maxBytes);
        if (!bytes || bytes.byteLength === 0) return json({ ok: false, error: "A file up to 20 MB is required" }, 413, origin);
        const extensionByType: Record<string, string> = {
          "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
          "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3", "audio/wav": "wav",
          "audio/mp4": "m4a", "audio/ogg": "ogg"
        };
        const projectId = textField(url.searchParams.get("projectId"), 128);
        if (projectId) {
          const project = await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{ id: string }>();
          if (!project) return json({ ok: false, error: "Project not found" }, 404, origin);
        }
        const key = "uploads/" + new Date().toISOString().slice(0, 10) + "/" + crypto.randomUUID() + "." + extensionByType[contentType];
        const digestInput = new Uint8Array(bytes.byteLength);
        digestInput.set(bytes);
        const checksum = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", digestInput.buffer))).map(value => value.toString(16).padStart(2, "0")).join("");
        const assetId = crypto.randomUUID();
        const mediaType = contentType.startsWith("image/") ? "image" : contentType.startsWith("video/") ? "video" : "audio";
        await env.RIRI_MEDIA.put(key, bytes, { httpMetadata: { contentType }, customMetadata: { uploadedBy: principal.ownerId, assetId, checksumSha256: checksum } });
        try {
          await env.RIRI_DB!.prepare(
            "INSERT INTO media_assets (id, project_id, object_key, media_type, mime_type, size_bytes, checksum_sha256, visibility, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, 'private', ?)"
          ).bind(assetId, projectId, key, mediaType, contentType, bytes.byteLength, checksum, JSON.stringify({ uploadedBy: principal.ownerId })).run();
          await env.RIRI_DB!.prepare(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)"
          ).bind(crypto.randomUUID(), principal.ownerId, "media.uploaded", "media_asset", assetId, JSON.stringify({ objectKey: key, contentType, sizeBytes: bytes.byteLength, checksumSha256: checksum, projectId })).run();
        } catch (error) {
          await env.RIRI_MEDIA.delete(key);
          throw error;
        }
        return json({ ok: true, asset: { id: assetId, projectId, objectKey: key, mediaType, contentType, sizeBytes: bytes.byteLength, checksumSha256: checksum, visibility: "private" } }, 201, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/agents") {
        return json({ ok: true, agents: registeredAgents.map((agent) => ({
          id: agent.id,
          name: agentDisplayNames[agent.id] ?? agent.id,
          capabilities: agent.capabilities,
          status: "registered",
          execution: "not_connected"
        })) }, 200, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/owner/summary") {
        const result = await env.RIRI_DB!.prepare("SELECT COUNT(*) AS total FROM projects").first<{ total: number }>();
        const tasks = await env.RIRI_DB!.prepare("SELECT COUNT(*) AS total FROM agent_tasks").first<{ total: number }>();
        const approvals = await env.RIRI_DB!.prepare("SELECT COUNT(*) AS total FROM approvals WHERE status = 'pending'").first<{ total: number }>();
        return json({ ok: true, projects: result?.total ?? 0, tasks: tasks?.total ?? 0, pendingApprovals: approvals?.total ?? 0 }, 200, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/clients") {
        const result = await env.RIRI_DB!.prepare("SELECT id, name, email, company, status, source, created_at, updated_at FROM clients ORDER BY updated_at DESC LIMIT 100").all();
        return json({ ok: true, clients: result.results ?? [] }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/clients") {
        const body = await readJson(request);
        const name = textField(body?.name, 160);
        const email = typeof body?.email === "string" && body.email.trim() ? body.email.trim().slice(0, 254) : null;
        const company = typeof body?.company === "string" ? body.company.trim().slice(0, 160) : null;
        const source = typeof body?.source === "string" ? body.source.trim().slice(0, 120) : null;
        if (!name) return json({ ok: false, error: "Client name is required" }, 400, origin);
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: "A valid email address is required" }, 400, origin);
        const id = crypto.randomUUID();
        await env.RIRI_DB!.prepare("INSERT INTO clients (id, name, email, company, source) VALUES (?, ?, ?, ?, ?)").bind(id, name, email, company, source).run();
        await env.RIRI_DB!.prepare("INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), principal.ownerId, "client.created", "client", id, JSON.stringify({ source })).run();
        return json({ ok: true, client: { id, name, email, company, source, status: "lead" } }, 201, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/channels") {
        const result = await env.RIRI_DB!.prepare("SELECT id, platform, display_name, external_account_id, status, created_at, updated_at FROM channels ORDER BY updated_at DESC LIMIT 100").all();
        return json({ ok: true, channels: result.results ?? [] }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/channels") {
        const body = await readJson(request);
        const platform = textField(body?.platform, 24)?.toLowerCase();
        const displayName = textField(body?.displayName, 160);
        const externalAccountId = typeof body?.externalAccountId === "string" && body.externalAccountId.trim() ? body.externalAccountId.trim().slice(0, 180) : null;
        if (!platform || !new Set(["youtube", "instagram", "facebook", "other"]).has(platform) || !displayName) return json({ ok: false, error: "A supported platform and displayName are required" }, 400, origin);
        const id = crypto.randomUUID();
        await env.RIRI_DB!.prepare("INSERT INTO channels (id, platform, display_name, external_account_id) VALUES (?, ?, ?, ?)").bind(id, platform, displayName, externalAccountId).run();
        await env.RIRI_DB!.prepare("INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), principal.ownerId, "channel.created", "channel", id, JSON.stringify({ platform })).run();
        return json({ ok: true, channel: { id, platform, displayName, externalAccountId, status: "disconnected" } }, 201, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/audio-voices/catalog") {
        if (!env.ELEVENLABS_API_KEY) return json({ok:false,error:"ElevenLabs is not configured on this development API. Add ELEVENLABS_API_KEY as a Worker secret."},503,origin);
        const language=textField(url.searchParams.get("language"),8);
        const gender=textField(url.searchParams.get("gender"),16);
        const age=textField(url.searchParams.get("age"),24);
        const search=textField(url.searchParams.get("search"),120);
        const pageSizeRaw=Number(url.searchParams.get("pageSize")??"24");
        const pageSize=Number.isSafeInteger(pageSizeRaw)?Math.min(100,Math.max(1,pageSizeRaw)):24;
        const cursor=textField(url.searchParams.get("cursor"),500);
        if(language&&!new Set(["en","hi"]).has(language)) return json({ok:false,error:"language must be en or hi"},400,origin);
        if(gender&&!new Set(["male","female","neutral"]).has(gender)) return json({ok:false,error:"gender must be male, female or neutral"},400,origin);
        if(age&&!new Set(["young","middle_aged","old"]).has(age)) return json({ok:false,error:"Provider age filter supports young, middle_aged or old. Baby, child and teen remain target-profile labels."},400,origin);
        const params=new URLSearchParams({page_size:String(pageSize)});
        if(language) params.set("language",language);
        if(gender) params.set("gender",gender);
        if(age) params.set("age",age);
        if(search) params.set("search",search);
        if(cursor) params.set("next_page_token",cursor);
        const upstream=await fetch("https://api.elevenlabs.io/v2/voices?"+params.toString(),{headers:{"xi-api-key":env.ELEVENLABS_API_KEY,"accept":"application/json"}});
        if(!upstream.ok) return json({ok:false,error:upstream.status===401||upstream.status===403?"ElevenLabs rejected the configured API key or its permissions.":"ElevenLabs voice catalogue request failed.",providerStatus:upstream.status},502,origin);
        const payload=await upstream.json() as {voices?:Array<{voice_id?:string;name?:string;category?:string;description?:string;labels?:Record<string,string>;preview_url?:string}>;has_more?:boolean;next_page_token?:string|null;total_count?:number};
        return json({ok:true,provider:"elevenlabs",voices:(payload.voices??[]).map(voice=>({voiceId:voice.voice_id??"",name:voice.name??"Unnamed voice",category:voice.category??null,description:voice.description??null,labels:voice.labels??{},previewUrl:voice.preview_url??null})).filter(voice=>voice.voiceId),hasMore:Boolean(payload.has_more),nextPageToken:payload.next_page_token??null,totalCount:payload.total_count??null},200,origin);
      }

      if (request.method === "GET" && url.pathname === "/api/audio-voices/google/catalog") {
        if (!env.GOOGLE_CLOUD_PROJECT_ID || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
          return json({ok:false,error:"Google Gemini TTS is not configured. Add the Google Cloud project ID and service-account credentials as development Worker secrets."},503,origin);
        }
        const search=textField(url.searchParams.get("search"),120);
        const type=textField(url.searchParams.get("type"),24)??"prebuilt";
        const pageSizeRaw=Number(url.searchParams.get("pageSize")??"50");
        const pageSize=Number.isSafeInteger(pageSizeRaw)?Math.min(50,Math.max(1,pageSizeRaw)):50;
        const pageToken=textField(url.searchParams.get("pageToken"),1000);
        if(!new Set(["prebuilt","prompted","replicated"]).has(type)) return json({ok:false,error:"type must be prebuilt, prompted or replicated"},400,origin);
        const accessToken=await googleAccessToken(env);
        if(!accessToken) return json({ok:false,error:"Google Cloud service-account authentication failed. Check the credentials and Vertex AI permissions."},502,origin);
        const params=new URLSearchParams({type,pageSize:String(pageSize)});
        if(search) params.set("search",search);
        if(pageToken) params.set("pageToken",pageToken);
        const upstream=await fetch("https://aiplatform.googleapis.com/v1beta1/projects/"+encodeURIComponent(env.GOOGLE_CLOUD_PROJECT_ID)+"/locations/global/voices?"+params.toString(),{headers:{authorization:"Bearer "+accessToken,accept:"application/json"}});
        if(!upstream.ok) return json({ok:false,error:upstream.status===401||upstream.status===403?"Google Cloud rejected the service account or its Vertex AI permissions.":"Google voice catalogue request failed.",providerStatus:upstream.status},502,origin);
        const payload=await upstream.json() as {voices?:Array<{id?:string;name?:string;languageCode?:string;language_code?:string;gender?:string;accent?:string;pitch?:string;persona?:string;description?:string;type?:string}>;nextPageToken?:string};
        const voices=(payload.voices??[]).map(voice=>({voiceId:voice.id??"",name:voice.name??voice.id??"Unnamed voice",languageCode:voice.languageCode??voice.language_code??null,gender:voice.gender??null,accent:voice.accent??null,pitch:voice.pitch??null,persona:voice.persona??null,description:voice.description??null,type:voice.type??type})).filter(voice=>voice.voiceId);
        return json({ok:true,provider:"google_gemini_tts",modelOptions:["gemini-3.8-flash-tts","gemini-3.8-flash-lite-tts"],voices,nextPageToken:payload.nextPageToken??null},200,origin);
      }

      if ((request.method === "GET" || request.method === "POST") && url.pathname === "/api/audio-voices") {
        if (request.method === "GET") {
          const projectId=textField(url.searchParams.get("projectId"),128);
          if(!projectId) return json({ok:false,error:"projectId query parameter is required"},400,origin);
          const project=await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{id:string}>();
          if(!project) return json({ok:false,error:"Project not found"},404,origin);
          const result=await env.RIRI_DB!.prepare("SELECT id,project_id,language,voice_gender,age_category,voice_label,provider,provider_voice_id FROM audio_voice_selections WHERE project_id=? ORDER BY language").bind(projectId).all<{id:string;project_id:string;language:string;voice_gender:string;age_category:string;voice_label:string;provider:string;provider_voice_id:string|null}>();
          if(!result.success) throw new Error("Audio voice selections could not be loaded");
          return json({ok:true,selections:(result.results??[]).map(row=>({id:row.id,projectId:row.project_id,language:row.language,gender:row.voice_gender,ageCategory:row.age_category,voiceLabel:row.voice_label,provider:row.provider,providerVoiceId:row.provider_voice_id}))},200,origin);
        }
        const body=await readJson(request);
        const projectId=textField(body?.projectId,128), language=textField(body?.language,8), gender=textField(body?.gender,16);
        const ageCategory=textField(body?.ageCategory,24)??"mature_adult";
        const label=textField(body?.voiceLabel,120), provider=textField(body?.provider,60)??"manual";
        const providerVoiceId=typeof body?.providerVoiceId==="string"&&body.providerVoiceId.trim()?body.providerVoiceId.trim().slice(0,180):null;
        if(!projectId || !language || !new Set(["en","hi"]).has(language) || !gender || !new Set(["male","female"]).has(gender) || !new Set(["baby","child","young","teen","mature_adult","senior"]).has(ageCategory) || !label) {
          return json({ok:false,error:"projectId, language (en/hi), gender (male/female), supported ageCategory and voiceLabel are required"},400,origin);
        }
        const project=await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{id:string}>();
        if(!project) return json({ok:false,error:"Project not found"},404,origin);
        const existing=await env.RIRI_DB!.prepare("SELECT id FROM audio_voice_selections WHERE project_id=? AND language=?").bind(projectId,language).first<{id:string}>();
        const id=existing?.id??crypto.randomUUID(), updatedAt=new Date().toISOString();
        await env.RIRI_DB!.prepare("INSERT INTO audio_voice_selections (id,project_id,language,voice_gender,age_category,voice_label,provider,provider_voice_id,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,language) DO UPDATE SET voice_gender=excluded.voice_gender,age_category=excluded.age_category,voice_label=excluded.voice_label,provider=excluded.provider,provider_voice_id=excluded.provider_voice_id,updated_at=excluded.updated_at").bind(id,projectId,language,gender,ageCategory,label,provider,providerVoiceId,updatedAt).run();
        await env.RIRI_DB!.prepare("INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,detail_json) VALUES (?,?,?,?,?,?)").bind(crypto.randomUUID(),principal.ownerId,"audio_voice.selected","project",projectId,JSON.stringify({language,gender,ageCategory,provider})).run();
        return json({ok:true,selection:{id,projectId,language,gender,ageCategory,voiceLabel:label,provider,providerVoiceId}},200,origin);
      }

      if (request.method === "POST" && url.pathname === "/api/audio-generation/approvals") {
        // Create a server-derived approval for one exact ElevenLabs speech request.
        // Client-supplied fingerprints or provider prices are never trusted.
        const body = await readJson(request);
        const projectId = textField(body?.projectId, 128);
        const language = textField(body?.language, 8);
        const textValue = textField(body?.text, 10000);
        const reason = textField(body?.reason, 2000) ?? "Owner approval requested for speech generation";
        if (!projectId || !language || !new Set(["en", "hi"]).has(language) || !textValue) {
          return json({ ok: false, error: "projectId, language (en/hi) and text (up to 10000 characters) are required" }, 400, origin);
        }
        const rate = Number(env.ELEVENLABS_COST_PER_1000_CHARS_MINOR);
        const currency = textField(env.ELEVENLABS_BILLING_CURRENCY, 3)?.toUpperCase();
        if (!Number.isSafeInteger(rate) || rate < 1 || !currency || !/^[A-Z]{3}$/.test(currency)) {
          return json({ ok: false, error: "provider_cost_configuration_required" }, 503, origin);
        }
        const project = await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{ id: string }>();
        if (!project) return json({ ok: false, error: "Project not found" }, 404, origin);
        const voice = await env.RIRI_DB!.prepare(
          "SELECT provider, provider_voice_id FROM audio_voice_selections WHERE project_id=? AND language=?"
        ).bind(projectId, language).first<{ provider: string; provider_voice_id: string | null }>();
        if (!voice || voice.provider !== "elevenlabs" || !voice.provider_voice_id) {
          return json({ ok: false, error: "An ElevenLabs voice must be selected for this project and language" }, 409, origin);
        }
        const estimatedCostMinor = estimateElevenLabsSpeechCost(textValue.length, rate);
        const budgetLimitMinor = body?.maxCostMinor === undefined ? estimatedCostMinor : body.maxCostMinor;
        if (!Number.isSafeInteger(budgetLimitMinor) || (budgetLimitMinor as number) < estimatedCostMinor) {
          return json({ ok: false, error: "maxCostMinor must cover the configured speech cost estimate" }, 400, origin);
        }
        const actionKind = "speech.generate";
        const payload = {
          projectId, language, text: textValue, providerId: "elevenlabs",
          voiceId: voice.provider_voice_id, outputFormat: "mp3"
        };
        const requestFingerprint = await createApprovalRequestFingerprint({
          actionKind, targetId: projectId, payload,
          amountMinor: estimatedCostMinor, currency
        });
        const approvalId = crypto.randomUUID();
        const now = new Date().toISOString();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        const details = JSON.stringify({ ...payload, estimatedCostMinor, currency });
        const result = await env.RIRI_DB!.batch([
          env.RIRI_DB!.prepare(
            "INSERT INTO approvals (id, action_type, title, details, task_id, action_kind, reason, requested_at, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(approvalId, "speech_generation", reason.slice(0, 120), details, null, actionKind, reason, now, projectId, requestFingerprint, expiresAt, budgetLimitMinor, currency),
          env.RIRI_DB!.prepare(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
          ).bind(crypto.randomUUID(), principal.ownerId, "approval.requested", "approval", approvalId,
            JSON.stringify({ actionKind, projectId, requestFingerprint, estimatedCostMinor, budgetLimitMinor, currency, expiresAt }))
        ]);
        if ((result[0]?.meta?.changes ?? 0) !== 1 || (result[1]?.meta?.changes ?? 0) !== 1) {
          throw new Error("Speech approval request and audit must persist atomically");
        }
        return json({ ok: true, approval: { id: approvalId, actionKind, projectId, requestFingerprint, estimatedCostMinor, budgetLimitMinor, currency, expiresAt, status: "pending" } }, 201, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/audio-generation/execute") {
        // All trusted approval fields are loaded from D1; the client supplies only
        // the approval ID. The single-use gate is consumed immediately before TTS.
        const body = await readJson(request);
        const approvalId = textField(body?.approvalId, 36);
        if (!approvalId || !/^[a-f0-9-]{36}$/i.test(approvalId)) {
          return json({ ok: false, error: "A valid approvalId is required" }, 400, origin);
        }
        if (!env.ELEVENLABS_API_KEY || !env.RIRI_MEDIA) {
          return json({ ok: false, error: "speech_provider_or_media_storage_not_configured" }, 503, origin);
        }
        const rate = Number(env.ELEVENLABS_COST_PER_1000_CHARS_MINOR);
        const currency = textField(env.ELEVENLABS_BILLING_CURRENCY, 3)?.toUpperCase();
        if (!Number.isSafeInteger(rate) || rate < 1 || !currency || !/^[A-Z]{3}$/.test(currency)) {
          return json({ ok: false, error: "provider_cost_configuration_required" }, 503, origin);
        }
        const approval = await env.RIRI_DB!.prepare(
          "SELECT id, action_kind, status, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency, consumed_at, executed_by, decided_by, details FROM approvals WHERE id=?"
        ).bind(approvalId).first<{
          id: string; action_kind: string; status: string; target_id: string; request_fingerprint: string;
          expires_at: string; budget_limit_minor: number | null; budget_currency: string | null;
          consumed_at: string | null; executed_by: string | null; decided_by: string | null; details: string | null;
        }>();
        if (!approval || approval.action_kind !== "speech.generate") return json({ ok: false, error: "Speech approval not found" }, 404, origin);
        if (approval.status !== "approved" || approval.consumed_at || !approval.decided_by) {
          return json({ ok: false, error: "Speech approval is not approved or has already been consumed" }, 409, origin);
        }
        if (approval.decided_by !== principal.ownerId) return json({ ok: false, error: "Approval must be executed by the verified approving owner" }, 403, origin);
        if (!approval.expires_at || Date.parse(approval.expires_at) <= Date.now()) {
          return json({ ok: false, error: "Speech approval has expired" }, 409, origin);
        }
        let details: JsonRecord;
        try {
          const parsed: unknown = JSON.parse(approval.details ?? "");
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
          details = parsed as JsonRecord;
        } catch {
          return json({ ok: false, error: "Speech approval payload is invalid" }, 409, origin);
        }
        const projectId = textField(details.projectId, 128);
        const language = textField(details.language, 8);
        const textValue = textField(details.text, 10000);
        const voiceId = textField(details.voiceId, 180);
        const estimatedCostMinor = details.estimatedCostMinor;
        if (!projectId || !language || !new Set(["en", "hi"]).has(language) || !textValue || !voiceId ||
            details.providerId !== "elevenlabs" || details.outputFormat !== "mp3" ||
            !Number.isSafeInteger(estimatedCostMinor) || details.currency !== currency ||
            approval.target_id !== projectId || approval.budget_currency !== currency ||
            !Number.isSafeInteger(approval.budget_limit_minor) ||
            (approval.budget_limit_minor as number) < (estimatedCostMinor as number)) {
          return json({ ok: false, error: "Speech approval scope or budget is invalid" }, 409, origin);
        }
        const voice = await env.RIRI_DB!.prepare(
          "SELECT provider, provider_voice_id FROM audio_voice_selections WHERE project_id=? AND language=?"
        ).bind(projectId, language).first<{ provider: string; provider_voice_id: string | null }>();
        if (!voice || voice.provider !== "elevenlabs" || voice.provider_voice_id !== voiceId) {
          return json({ ok: false, error: "Selected provider voice no longer matches the approved request" }, 409, origin);
        }
        const currentEstimate = estimateElevenLabsSpeechCost(textValue.length, rate);
        if (currentEstimate !== estimatedCostMinor) return json({ ok: false, error: "Provider cost estimate changed; request a new approval" }, 409, origin);
        const requestFingerprint = await createApprovalRequestFingerprint({
          actionKind: "speech.generate", targetId: projectId,
          payload: { projectId, language, text: textValue, providerId: "elevenlabs", voiceId, outputFormat: "mp3" },
          amountMinor: currentEstimate, currency
        });
        if (requestFingerprint !== approval.request_fingerprint) {
          return json({ ok: false, error: "Speech request fingerprint does not match the approved request" }, 409, origin);
        }
        const execution = await executeApprovedAction(env.RIRI_DB!, {
          approvalId, actionKind: "speech.generate", targetId: projectId, requestFingerprint,
          now: new Date().toISOString(), executorId: principal.ownerId,
          amountMinor: currentEstimate, currency
        }, async () => {
          const audio = await synthesizeElevenLabsSpeech(
            { apiKey: env.ELEVENLABS_API_KEY!, costPerThousandCharactersMinor: rate, currency },
            { text: textValue, voiceId, outputFormat: "mp3" }
          );
          const assetId = crypto.randomUUID();
          const objectKey = "generated-audio/" + new Date().toISOString().slice(0, 10) + "/" + assetId + ".mp3";
          const checksumInput = new Uint8Array(audio.byteLength);
          checksumInput.set(audio);
          const checksum = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", checksumInput.buffer))).map(value => value.toString(16).padStart(2, "0")).join("");
          await env.RIRI_MEDIA!.put(objectKey, audio, {
            httpMetadata: { contentType: "audio/mpeg" },
            customMetadata: { uploadedBy: principal.ownerId, assetId, checksumSha256: checksum, provider: "elevenlabs" }
          });
          try {
            const saved = await env.RIRI_DB!.batch([
              env.RIRI_DB!.prepare(
                "INSERT INTO media_assets (id, project_id, object_key, media_type, mime_type, size_bytes, checksum_sha256, visibility, metadata_json) VALUES (?, ?, ?, 'audio', 'audio/mpeg', ?, ?, 'private', ?)"
              ).bind(assetId, projectId, objectKey, audio.byteLength, checksum, JSON.stringify({ generatedBy: principal.ownerId, provider: "elevenlabs", language, approvalId })),
              env.RIRI_DB!.prepare(
                "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)"
              ).bind(crypto.randomUUID(), principal.ownerId, "audio.generated", "media_asset", assetId,
                JSON.stringify({ projectId, language, provider: "elevenlabs", approvalId, sizeBytes: audio.byteLength, checksumSha256: checksum }))
            ]);
            if (saved.length !== 2 || saved.some(item => !item.success)) throw new Error("Generated audio asset persistence failed");
          } catch (error) {
            await env.RIRI_MEDIA!.delete(objectKey);
            throw error;
          }
          return { assetId, projectId, objectKey, mimeType: "audio/mpeg", sizeBytes: audio.byteLength, checksumSha256: checksum };
        });
        if (!execution.authorized) return json({ ok: false, error: "Speech approval could not be consumed" }, 409, origin);
        return json({ ok: true, asset: execution.value }, 201, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/audio-generation/approvals/consume") {
        // Client-supplied approval metadata is never an authorization decision.
        // Keep this endpoint unavailable until a trusted server-side approval
        // record is loaded and atomically bound to the exact request/action.
        return json({ ok: false, error: "server_side_approval_record_required" }, 503, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/audio-generation/preflight") {
        const body = await readJson(request);
        const projectId = textField(body?.projectId, 128);
        const language = textField(body?.language, 8);
        const textValue = textField(body?.text, 10000);
        if (!projectId || !language || !new Set(["en", "hi"]).has(language) || !textValue) {
          return json({ ok: false, error: "projectId, language (en/hi) and non-empty text (up to 10000 characters) are required" }, 400, origin);
        }
        const project = await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{ id: string }>();
        if (!project) return json({ ok: false, error: "Project not found" }, 404, origin);
        const voice = await env.RIRI_DB!.prepare("SELECT voice_gender, age_category, voice_label, provider, provider_voice_id FROM audio_voice_selections WHERE project_id=? AND language=?").bind(projectId, language).first<{ voice_gender: string; age_category: string; voice_label: string; provider: string; provider_voice_id: string | null }>();
        if (!voice) return json({ ok: false, error: "Save a voice selection for this project and language before requesting speech" }, 409, origin);
        const providerConfigured = Boolean(voice.provider && voice.provider !== "manual" && voice.provider_voice_id);
        return json({
          ok: true,
          preflight: {
            projectId,
            language,
            voice: { gender: voice.voice_gender, ageCategory: voice.age_category, label: voice.voice_label, provider: voice.provider, providerVoiceIdConfigured: Boolean(voice.provider_voice_id) },
            canGenerate: false,
            execution: "not_connected",
            reason: providerConfigured ? "The selected provider adapter is not connected to RiRi 6.0 yet." : "A non-manual provider and provider voice ID are required before generation can be connected.",
            textCharacters: textValue.length
          }
        }, 200, origin);
      }

      if ((request.method === "GET" || request.method === "POST") && url.pathname === "/api/movie-timelines") {
        if (request.method === "GET") {
          const id = textField(url.searchParams.get("id"), 128);
          const projectId = textField(url.searchParams.get("projectId"), 128);
          if (!id || !projectId) return json({ ok:false, error:"id and projectId query parameters are required" },400,origin);
          const row = await env.RIRI_DB!.prepare("SELECT id,project_id,duration_ms FROM movie_timelines WHERE id=? AND project_id=?").bind(id,projectId).first<{id:string;project_id:string;duration_ms:number}>();
          if (!row) return json({ok:false,error:"Movie timeline not found"},404,origin);
          const tracks = await env.RIRI_DB!.prepare("SELECT id,kind,language,asset_id,start_ms,duration_ms,gain_millidb,muted FROM movie_timeline_tracks WHERE timeline_id=? ORDER BY start_ms,id").bind(id).all<{id:string;kind:string;language:string;asset_id:string;start_ms:number;duration_ms:number;gain_millidb:number;muted:number}>();
          if (!tracks.success) throw new Error("Movie timeline tracks could not be loaded");
          return json({ok:true,timeline:{id:row.id,projectId:row.project_id,durationMs:row.duration_ms,tracks:(tracks.results??[]).map(t=>({id:t.id,kind:t.kind,language:t.language,assetId:t.asset_id,startMs:t.start_ms,durationMs:t.duration_ms,gainMilliDb:t.gain_millidb,muted:t.muted===1}))}},200,origin);
        }
        const body = await readJson(request);
        const projectId = textField(body?.projectId,128);
        const durationMs = body?.durationMs;
        if (!projectId || !Number.isSafeInteger(durationMs) || (durationMs as number)<=0 || (durationMs as number)>86400000 || !Array.isArray(body?.tracks)) {
          return json({ok:false,error:"projectId, durationMs (1 ms to 24 hours) and tracks[] are required"},400,origin);
        }
        const project = await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id=?").bind(projectId).first<{id:string}>();
        if (!project) return json({ok:false,error:"Project not found"},404,origin);
        const timelineId = textField(body?.id,128) ?? crypto.randomUUID();
        const tracks = body.tracks;
        const ids = new Set<string>();
        const allowedKinds = new Set(["dialogue","narration","music","sound_effect","subtitle"]);
        for (const value of tracks) {
          if (!value || typeof value!=="object" || Array.isArray(value)) return json({ok:false,error:"Each track must be an object"},400,origin);
          const t=value as JsonRecord;
          const id=textField(t.id,128), kind=textField(t.kind,32), language=textField(t.language,16), assetId=textField(t.assetId,128);
          if (!id || ids.has(id) || !kind || !allowedKinds.has(kind) || !language || !assetId ||
              !Number.isSafeInteger(t.startMs) || (t.startMs as number)<0 ||
              !Number.isSafeInteger(t.durationMs) || (t.durationMs as number)<=0 ||
              (t.startMs as number)+(t.durationMs as number)>(durationMs as number) ||
              !Number.isSafeInteger(t.gainMilliDb) || (t.gainMilliDb as number)<-60000 || (t.gainMilliDb as number)>12000 ||
              (t.muted!==true && t.muted!==false)) return json({ok:false,error:"Track fields, timing, gain or muted value are invalid"},400,origin);
          ids.add(id);
        }
        const existing = await env.RIRI_DB!.prepare("SELECT project_id FROM movie_timelines WHERE id=?").bind(timelineId).first<{project_id:string}>();
        if (existing && existing.project_id!==projectId) return json({ok:false,error:"Timeline id belongs to a different project"},409,origin);
        for (const value of tracks) {
          const assetId=(value as JsonRecord).assetId as string;
          const asset=await env.RIRI_DB!.prepare("SELECT id FROM media_assets WHERE id=? AND project_id=?").bind(assetId,projectId).first<{id:string}>();
          if (!asset) return json({ok:false,error:"Every timeline asset must belong to the same project"},400,origin);
        }
        const statements = [
          env.RIRI_DB!.prepare("INSERT INTO movie_timelines (id,project_id,duration_ms,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET duration_ms=excluded.duration_ms,updated_at=excluded.updated_at WHERE movie_timelines.project_id=excluded.project_id").bind(timelineId,projectId,durationMs,new Date().toISOString()),
          env.RIRI_DB!.prepare("DELETE FROM movie_timeline_tracks WHERE timeline_id=?").bind(timelineId),
          ...tracks.map((value:unknown)=>{const t=value as JsonRecord;return env.RIRI_DB!.prepare("INSERT INTO movie_timeline_tracks (id,timeline_id,kind,language,asset_id,start_ms,duration_ms,gain_millidb,muted) VALUES (?,?,?,?,?,?,?,?,?)").bind(t.id,timelineId,t.kind,t.language,t.assetId,t.startMs,t.durationMs,t.gainMilliDb,t.muted?1:0);})
        ];
        const batch = await env.RIRI_DB!.batch(statements);
        if (batch.length!==statements.length || batch.some(result=>!result.success)) throw new Error("Movie timeline batch save failed");
        await env.RIRI_DB!.prepare("INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,detail_json) VALUES (?,?,?,?,?,?)").bind(crypto.randomUUID(),principal.ownerId,"movie_timeline.saved","movie_timeline",timelineId,JSON.stringify({projectId,trackCount:tracks.length})).run();
        return json({ok:true,timeline:{id:timelineId,projectId,durationMs,tracks}},200,origin);
      }

      if ((request.method === "GET" || request.method === "POST") && url.pathname === "/api/story-projects") {
        if (request.method === "GET") {
          const projectId = textField(url.searchParams.get("projectId"), 128);
          if (!projectId) return json({ ok: false, error: "projectId query parameter is required" }, 400, origin);
          const storyRow = await env.RIRI_DB!.prepare("SELECT id,project_id,title,logline,language,target_audience FROM story_projects WHERE project_id=?").bind(projectId).first<{id:string;project_id:string;title:string;logline:string;language:string;target_audience:string}>();
          if (!storyRow) return json({ ok: false, error: "Story project not found" }, 404, origin);
          const characterRows = await env.RIRI_DB!.prepare("SELECT id,name,species,role,profile_json FROM story_characters WHERE story_project_id=? ORDER BY created_at,id").bind(storyRow.id).all<{id:string;name:string;species:string;role:string;profile_json:string}>();
          const sceneRows = await env.RIRI_DB!.prepare("SELECT id,sequence,scene_json FROM story_scenes WHERE story_project_id=? ORDER BY sequence").bind(storyRow.id).all<{id:string;sequence:number;scene_json:string}>();
          if (!characterRows.success || !sceneRows.success) throw new Error("Story children could not be loaded");
          const story = { id: storyRow.id, projectId: storyRow.project_id, title: storyRow.title, logline: storyRow.logline, language: storyRow.language, targetAudience: storyRow.target_audience,
            characters: (characterRows.results ?? []).map(item => ({ id:item.id, name:item.name, species:item.species, role:item.role, profileJson:item.profile_json })),
            scenes: (sceneRows.results ?? []).map(item => ({ id:item.id, sequence:item.sequence, sceneJson:item.scene_json })) };
          return story ? json({ ok: true, story }, 200, origin) : json({ ok: false, error: "Story project not found" }, 404, origin);
        }
        const body = await readJson(request);
        const projectId = textField(body?.projectId, 128);
        const title = textField(body?.title, 200);
        const logline = textField(body?.logline, 4000);
        const language = textField(body?.language, 16);
        const targetAudience = textField(body?.targetAudience, 160);
        if (!projectId || !title || !logline || !language || !targetAudience ||
            !Array.isArray(body?.characters) || !Array.isArray(body?.scenes)) {
          return json({ ok: false, error: "projectId, title, logline, language, targetAudience, characters[] and scenes[] are required" }, 400, origin);
        }
        const project = await env.RIRI_DB!.prepare("SELECT id FROM projects WHERE id = ?").bind(projectId).first<{ id: string }>();
        if (!project) return json({ ok: false, error: "Project not found" }, 404, origin);
        if (body.characters.some((value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return true;
          const item=value as JsonRecord;
          return !textField(item.id,128) || !textField(item.name,120) || !textField(item.species,80) || !textField(item.role,120) || !item.profile || typeof item.profile!=="object" || Array.isArray(item.profile);
        })) return json({ok:false,error:"Each character needs id, name, species, role and profile object"},400,origin);
        if (body.scenes.some((value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return true;
          const item=value as JsonRecord;
          return !textField(item.id,128) || !Number.isSafeInteger(item.sequence) || (item.sequence as number)<1 || !item.scene || typeof item.scene!=="object" || Array.isArray(item.scene);
        })) return json({ok:false,error:"Each scene needs id, positive sequence and scene object"},400,origin);
        const characters = body.characters.map((value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid character record");
          const item = value as JsonRecord;
          const id = textField(item.id, 128), name = textField(item.name, 120);
          const species = textField(item.species, 80), role = textField(item.role, 120);
          const profile = item.profile && typeof item.profile === "object" && !Array.isArray(item.profile) ? item.profile : null;
          if (!id || !name || !species || !role || !profile) throw new Error("Each character needs id, name, species, role and profile object");
          return { id, name, species, role, profileJson: JSON.stringify(profile) };
        });
        const scenes = body.scenes.map((value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid scene record");
          const item = value as JsonRecord;
          const id = textField(item.id, 128);
          const sequence = item.sequence;
          const scene = item.scene && typeof item.scene === "object" && !Array.isArray(item.scene) ? item.scene : null;
          if (!id || !Number.isSafeInteger(sequence) || !scene) throw new Error("Each scene needs id, positive sequence and scene object");
          return { id, sequence: sequence as number, sceneJson: JSON.stringify(scene) };
        });
        const existing = await env.RIRI_DB!.prepare("SELECT id FROM story_projects WHERE project_id=?").bind(projectId).first<{id:string}>();
        const storyId = textField(body?.id, 128) ?? existing?.id ?? crypto.randomUUID();
        if (existing && existing.id !== storyId) return json({ok:false,error:"Project already has a different story project id"},409,origin);
        const existingId = await env.RIRI_DB!.prepare("SELECT project_id FROM story_projects WHERE id=?").bind(storyId).first<{project_id:string}>();
        if (existingId && existingId.project_id !== projectId) return json({ok:false,error:"Story project id belongs to a different project"},409,origin);
        const characterIds = new Set<string>();
        for (const character of characters) {
          if (characterIds.has(character.id)) return json({ok:false,error:"Character ids must be unique"},400,origin);
          characterIds.add(character.id);
          try { const profile=JSON.parse(character.profileJson); if (!profile || typeof profile!=="object" || Array.isArray(profile)) throw new Error(); }
          catch { return json({ok:false,error:"Character profile must be a JSON object"},400,origin); }
        }
        const sceneIds = new Set<string>(), sceneSequences = new Set<number>();
        for (const scene of scenes) {
          if (!Number.isSafeInteger(scene.sequence) || scene.sequence < 1 || sceneIds.has(scene.id) || sceneSequences.has(scene.sequence)) return json({ok:false,error:"Scene IDs and positive sequence numbers must be unique"},400,origin);
          sceneIds.add(scene.id); sceneSequences.add(scene.sequence);
          try { const data=JSON.parse(scene.sceneJson); if (!data || typeof data!=="object" || Array.isArray(data)) throw new Error(); }
          catch { return json({ok:false,error:"Scene data must be a JSON object"},400,origin); }
        }
        const story = { id:storyId, projectId, title, logline, language, targetAudience, characters, scenes };
        const updatedAt = new Date().toISOString();
        const statements = [
          env.RIRI_DB!.prepare("INSERT INTO story_projects (id,project_id,title,logline,language,target_audience,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,logline=excluded.logline,language=excluded.language,target_audience=excluded.target_audience,updated_at=excluded.updated_at WHERE story_projects.project_id=excluded.project_id").bind(storyId,projectId,title,logline,language,targetAudience,updatedAt),
          env.RIRI_DB!.prepare("DELETE FROM story_characters WHERE story_project_id=?").bind(storyId),
          env.RIRI_DB!.prepare("DELETE FROM story_scenes WHERE story_project_id=?").bind(storyId),
          ...characters.map(character => env.RIRI_DB!.prepare("INSERT INTO story_characters (id,story_project_id,name,species,role,profile_json) VALUES (?,?,?,?,?,?)").bind(character.id,storyId,character.name,character.species,character.role,character.profileJson)),
          ...scenes.map(scene => env.RIRI_DB!.prepare("INSERT INTO story_scenes (id,story_project_id,sequence,scene_json,updated_at) VALUES (?,?,?,?,?)").bind(scene.id,storyId,scene.sequence,scene.sceneJson,updatedAt))
        ];
        const batchResult = await env.RIRI_DB!.batch(statements);
        if (batchResult.length !== statements.length || batchResult.some(result => !result.success)) throw new Error("Story project batch save failed");
        await env.RIRI_DB!.prepare(
          "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), principal.ownerId, "story_project.saved", "story_project", story.id, JSON.stringify({ projectId, characterCount: characters.length, sceneCount: scenes.length })).run();
        return json({ ok: true, story }, 200, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/projects") {
        const result = await env.RIRI_DB!.prepare(
          "SELECT id, name, description, status, created_at, updated_at FROM projects ORDER BY updated_at DESC LIMIT 100"
        ).all();
        return json({ ok: true, projects: result.results ?? [] }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/projects") {
        const body = await readJson(request);
        const name = textField(body?.name, 120);
        const description = typeof body?.description === "string" ? body.description.slice(0, 2000) : null;
        if (!name) return json({ ok: false, error: "Project name is required (1–120 characters)" }, 400, origin);
        const id = crypto.randomUUID();
        await env.RIRI_DB!.prepare(
          "INSERT INTO projects (id, name, description) VALUES (?, ?, ?)"
        ).bind(id, name, description).run();
        await env.RIRI_DB!.prepare(
          "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), principal.ownerId, "project.created", "project", id).run();
        return json({ ok: true, project: { id, name, description, status: "planning" } }, 201, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/audit-logs") {
        const result = await env.RIRI_DB!.prepare(
          "SELECT id, actor_id, action, target_type, target_id, detail_json, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 100"
        ).all();
        return json({ ok: true, auditLogs: result.results ?? [] }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/approvals") {
        const body = await readJson(request);
        const actionKind = textField(body?.actionKind, 40);
        const reason = textField(body?.reason, 2000);
        const allowedKinds = new Set(["spend", "publish", "outreach", "finance", "permission_change", "production_deploy", "speech.generate"]);
        if (!actionKind || !allowedKinds.has(actionKind) || !reason) {
          return json({ ok: false, error: "A supported actionKind and reason are required" }, 400, origin);
        }
        const taskId = typeof body?.taskId === "string" && body.taskId.trim() ? body.taskId.trim() : null;
        const targetId = textField(body?.targetId, 256);
        const budgetLimitMinor = body?.budgetLimitMinor;
        const budgetCurrency = textField(body?.budgetCurrency, 3)?.toUpperCase() ?? null;
        if (!targetId) return json({ ok: false, error: "A targetId is required so approval is bound to one exact action target" }, 400, origin);
        if (budgetLimitMinor !== undefined && (!Number.isSafeInteger(budgetLimitMinor) || (budgetLimitMinor as number) < 0)) {
          return json({ ok: false, error: "budgetLimitMinor must be a non-negative safe integer" }, 400, origin);
        }
        if ((budgetLimitMinor === undefined) !== (budgetCurrency === null) || (budgetCurrency !== null && !/^[A-Z]{3}$/.test(budgetCurrency))) {
          return json({ ok: false, error: "A budget limit and three-letter currency must be supplied together" }, 400, origin);
        }
        if (taskId) {
          const task = await env.RIRI_DB!.prepare(
            "SELECT id FROM agent_tasks WHERE id = ?"
          ).bind(taskId).first<{ id: string }>();
          if (!task) return json({ ok: false, error: "Task not found" }, 404, origin);
        }
        // Canonical, versioned fingerprint is derived only from validated server-side scope.
        // Never accept a client-supplied digest as proof of approval.
        const requestFingerprint = await createApprovalRequestFingerprint({
          actionKind,
          targetId,
          payload: { taskId, reason },
          amountMinor: budgetLimitMinor === undefined ? undefined : budgetLimitMinor as number,
          currency: budgetCurrency ?? undefined
        });
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        const id = crypto.randomUUID();
        const creationBatch = await env.RIRI_DB!.batch([
          env.RIRI_DB!.prepare(
            "INSERT INTO approvals (id, action_type, title, details, task_id, action_kind, reason, requested_at, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(id, actionKind, reason.slice(0, 120), reason, taskId, actionKind, reason, new Date().toISOString(), targetId, requestFingerprint, expiresAt, budgetLimitMinor ?? null, budgetCurrency),
          // Persist the audit record in the same D1 transaction as the approval.
          env.RIRI_DB!.prepare(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
          ).bind(crypto.randomUUID(), principal.ownerId, "approval.requested", "approval", id, JSON.stringify({ actionKind, taskId, targetId, requestFingerprint, expiresAt, budgetLimitMinor: budgetLimitMinor ?? null, budgetCurrency }))
        ]);
        if ((creationBatch[0]?.meta?.changes ?? 0) !== 1) {
          throw new Error("Approval request could not be persisted");
        }
        if ((creationBatch[1]?.meta?.changes ?? 0) !== 1) {
          throw new Error("Approval request audit could not be persisted");
        }
        return json({ ok: true, approval: { id, taskId, actionKind, reason, targetId, requestFingerprint, expiresAt, budgetLimitMinor: budgetLimitMinor ?? null, budgetCurrency, status: "pending" } }, 201, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/approvals") {
        const result = await env.RIRI_DB!.prepare(
          "SELECT id, task_id, action_kind, reason, status, requested_at, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency, consumed_at, executed_by FROM approvals ORDER BY requested_at DESC LIMIT 100"
        ).all();
        return json({ ok: true, approvals: result.results ?? [] }, 200, origin);
      }

      const approvalDecisionMatch = url.pathname.match(/^\/api\/approvals\/([a-f0-9-]{36})\/decision$/i);
      if (request.method === "POST" && approvalDecisionMatch) {
        // Approval decisions are privileged: temporary bearer-token compatibility is not MFA.
        if (principal.authMethod !== "session") {
          return json({ ok: false, error: "A verified owner MFA session is required to decide approvals" }, 403, origin);
        }
        const body = await readJson(request);
        const decision = body?.decision;
        if (decision !== "approved" && decision !== "rejected") {
          return json({ ok: false, error: "Decision must be approved or rejected" }, 400, origin);
        }
        const approvalId = approvalDecisionMatch[1];
        const existing = await env.RIRI_DB!.prepare(
          "SELECT id, status FROM approvals WHERE id = ?"
        ).bind(approvalId).first<{ id: string; status: string }>();
        if (!existing) return json({ ok: false, error: "Approval not found" }, 404, origin);
        if (existing.status !== "pending") {
          return json({ ok: false, error: "Approval is no longer pending" }, 409, origin);
        }
        const decisionBatch = await env.RIRI_DB!.batch([
          env.RIRI_DB!.prepare(
            "UPDATE approvals SET status = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), decided_by = ? WHERE id = ? AND status = 'pending' AND expires_at > ?"
          ).bind(decision, principal.ownerId, approvalId, new Date().toISOString()),
          // D1 batch is transactional and sequential. The audit insert is conditional
          // on the immediately preceding UPDATE changing exactly one pending approval.
          env.RIRI_DB!.prepare(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
          ).bind(crypto.randomUUID(), principal.ownerId, "approval." + decision, "approval", approvalId, JSON.stringify({ decision }))
        ]);
        if ((decisionBatch[0]?.meta?.changes ?? 0) !== 1) {
          return json({ ok: false, error: "Approval was already decided" }, 409, origin);
        }
        if ((decisionBatch[1]?.meta?.changes ?? 0) !== 1) {
          throw new Error("Approval decision audit could not be persisted");
        }
        return json({ ok: true, approval: { id: approvalId, status: decision } }, 200, origin);
      }

      const taskExecutionMatch = url.pathname.match(/^\/api\/tasks\/([a-f0-9-]{36})\/execute$/i);
      if (request.method === "POST" && taskExecutionMatch) {
        const taskId = taskExecutionMatch[1];
        const task = await env.RIRI_DB!.prepare(
          "SELECT id, project_id, status FROM agent_tasks WHERE id = ?"
        ).bind(taskId).first<{ id: string; project_id: string; status: string }>();
        if (!task) return json({ ok: false, error: "Task not found" }, 404, origin);
        if (task.status !== "queued") return json({ ok: false, error: "Only queued tasks can be scheduled" }, 409, origin);
        if (!task.project_id) return json({ ok: false, error: "Task has no project scope" }, 409, origin);
        const project = await env.RIRI_DB!.prepare(
          "SELECT id FROM projects WHERE id = ?"
        ).bind(task.project_id).first<{ id: string }>();
        if (!project) return json({ ok: false, error: "Task project scope is invalid" }, 409, origin);
        await env.RIRI_DB!.prepare(
          "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), principal.ownerId, "task.execution_requested", "agent_task", task.id,
          JSON.stringify({ projectId: task.project_id, executionMode: "scheduled-d1-queue" })).run();
        return json({ ok: true, status: "queued", executionMode: "scheduled-d1-queue", taskId: task.id }, 202, origin);
      }

      if (request.method === "GET" && url.pathname === "/api/tasks") {
        const result = await env.RIRI_DB!.prepare(
          "SELECT id, project_id, agent_id, objective, status, estimated_cost_minor, currency, created_at FROM agent_tasks ORDER BY created_at DESC LIMIT 100"
        ).all();
        return json({ ok: true, tasks: result.results ?? [] }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/tasks") {
        const body = await readJson(request);
        const objective = textField(body?.objective, 2000);
        const agentId = textField(body?.agentId, 100);
        const projectId = typeof body?.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
        if (!objective || !agentId || !projectId) {
          return json({ ok: false, error: "Objective, registered agentId and projectId are required" }, 400, origin);
        }
        if (!registeredAgents.some((agent) => agent.id === agentId)) {
          return json({ ok: false, error: "Unknown agentId; choose an agent returned by GET /api/agents" }, 400, origin);
        }
        if (projectId) {
          const project = await env.RIRI_DB!.prepare(
            "SELECT id FROM projects WHERE id = ?"
          ).bind(projectId).first<{ id: string }>();
          if (!project) return json({ ok: false, error: "Project not found" }, 404, origin);
        }
        const id = crypto.randomUUID();
        await env.RIRI_DB!.prepare(
          "INSERT INTO agent_tasks (id, project_id, agent_id, objective) VALUES (?, ?, ?, ?)"
        ).bind(id, projectId, agentId, objective).run();
        await env.RIRI_DB!.prepare(
          "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), principal.ownerId, "task.queued", "agent_task", id).run();
        return json({ ok: true, task: { id, projectId, agentId, objective, status: "queued" } }, 201, origin);
      }

      return json({ ok: false, error: "Route not found" }, 404, origin);
    } catch {
      return json({ ok: false, error: "Internal server error" }, 500, origin);
    }
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.RIRI_DB) return;
    ctx.waitUntil((async () => {
      const db = env.RIRI_DB as unknown as import("../../../packages/task-queue/src/d1-task-queue").D1QueueDatabase;
      const queue = new D1TaskQueue(db);
      await queue.recoverExpired();
      const projects = await env.RIRI_DB!.prepare(
        "SELECT DISTINCT project_id FROM agent_tasks WHERE status='queued' AND project_id IS NOT NULL ORDER BY project_id LIMIT 5"
      ).all<{ project_id: string }>();
      for (const row of projects.results ?? []) {
        const projectId = row.project_id;
        if (!projectId) continue;
        const providerRuntime = createProjectProviderRuntime(projectId, env);
        await runProjectQueueBatch({
          db,
          projectId,
          // Only agents with a trusted, project-specific read-only provider binding are claimable.
          // Unknown projects and missing credentials remain planner-only / queued by design.
          agentIds: providerRuntime.agentIds,
          batchSize: 3,
          execute: async task => {
            const agent = createDefaultAgentRegistry().get(task.agent_id);
            const result = await runAgent(agent, {
              task: { id: task.id, projectId: task.project_id, objective: task.objective, requestedBy: "system:queue-worker" },
              now: new Date().toISOString(),
              attempt: task.attempt_count,
              providers: providerRuntime.providers
            });
            if (result.status === "failed") throw new Error("agent_execution_failed");
            return result;
          }
        });
      }
    })());
  },
};