import { getOwnerSession } from "./owner-session.js";
import { verifySessionCsrfToken } from "./csrf-token.js";

const SESSION_COOKIE = "__Host-riri6_session";

// Cookie-authenticated API requests must prove the exact configured browser
// origin. Accept Referer-only requests for browser GETs that omit Origin.
function isTrustedBrowserRequest(request, env) {
  const configured = typeof env?.RIRI6_APP_ORIGIN === "string" ? env.RIRI6_APP_ORIGIN.trim() : "";
  let expectedOrigin;
  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:" || parsed.origin !== configured) return false;
    expectedOrigin = parsed.origin;
  } catch {
    return false;
  }

  const origin = request.headers.get("Origin");
  const referer = request.headers.get("Referer");
  if (!origin && !referer) return false;
  if (origin && origin !== expectedOrigin) return false;
  if (referer) {
    try {
      if (new URL(referer).origin !== expectedOrigin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

// Explicit route-to-capability registry. Unlisted paths/methods are denied.
const ROUTE_PERMISSIONS = new Map([
  ["POST /api/agents/tasks", "agent_tasks:create"],
  ["GET /api/agents/tasks/:taskId", "agent_tasks:read"],
  ["GET /api/agents/tasks/:taskId/audit", "agent_tasks:audit:read"],
  ["POST /api/orchestrator/plans", "orchestrator:plans:create"],
  ["POST /api/orchestrator/plans/:planId/advance", "orchestrator:plans:advance"],
  ["POST /api/agents/execute", "agent_tasks:execute"],
  ["POST /api/agents/registry/sync", "agent_registry:sync"],
  ["GET /api/approvals", "approvals:read"],
  ["POST /api/approvals/patch", "approvals:request_patch"],
  ["POST /api/approvals/:approvalId/execute-patch", "approvals:execute_patch"],
  ["POST /api/approvals/:approvalId/decision", "approvals:decide"]
]);

function routePermission(method, pathname) {
  if (method === "POST" && pathname === "/api/agents/tasks") return ROUTE_PERMISSIONS.get("POST /api/agents/tasks");
  if (method === "POST" && pathname === "/api/orchestrator/plans") return ROUTE_PERMISSIONS.get("POST /api/orchestrator/plans");
  if (method === "POST" && pathname.startsWith("/api/orchestrator/plans/") && pathname.endsWith("/advance") && pathname.slice("/api/orchestrator/plans/".length, -"/advance".length).length > 0 && !pathname.slice("/api/orchestrator/plans/".length, -"/advance".length).includes("/")) return ROUTE_PERMISSIONS.get("POST /api/orchestrator/plans/:planId/advance");
  if (method === "POST" && pathname === "/api/agents/execute") return ROUTE_PERMISSIONS.get("POST /api/agents/execute");
  if (method === "POST" && pathname === "/api/agents/registry/sync") return ROUTE_PERMISSIONS.get("POST /api/agents/registry/sync");
  if (method === "GET" && pathname === "/api/approvals") return ROUTE_PERMISSIONS.get("GET /api/approvals");
  if (method === "POST" && pathname === "/api/approvals/patch") return ROUTE_PERMISSIONS.get("POST /api/approvals/patch");
  if (method === "POST" && /^\/api\/approvals\/[^/]+\/decision$/.test(pathname)) return ROUTE_PERMISSIONS.get("POST /api/approvals/:approvalId/decision");
  if (method === "POST" && /^\/api\/approvals\/[^/]+\/execute-patch$/.test(pathname)) return ROUTE_PERMISSIONS.get("POST /api/approvals/:approvalId/execute-patch");
  if (method === "GET" && /^\/api\/agents\/tasks\/[^/]+\/audit$/.test(pathname)) {
    return ROUTE_PERMISSIONS.get("GET /api/agents/tasks/:taskId/audit");
  }
  if (method === "GET" && /^\/api\/agents\/tasks\/[^/]+$/.test(pathname)) {
    return ROUTE_PERMISSIONS.get("GET /api/agents/tasks/:taskId");
  }
  return null;
}

export function permissionForRoute(method, pathname) {
  return routePermission(method, pathname);
}

export async function authorizeOwnerRequest(request, env, options = {}) {
  const permission = routePermission(request.method, new URL(request.url).pathname);
  if (!permission) return { allowed: false, status: 403, reason: "permission_denied" };
  if (!env?.RIRI6_DB || typeof env.OWNER_ID !== "string" || !env.OWNER_ID.trim()) {
    return { allowed: false, status: 503, reason: "authorization_unavailable" };
  }
  if (!isTrustedBrowserRequest(request, env)) {
    return { allowed: false, status: 403, reason: "origin_not_allowed" };
  }
  let session;
  try {
    session = await getOwnerSession(env, request.headers.get("Cookie"), { cookieName: SESSION_COOKIE });
  } catch {
    return { allowed: false, status: 503, reason: "authentication_unavailable" };
  }
  if (!session || session.owner_id !== env.OWNER_ID || session.mfa_verified !== 1) {
    return { allowed: false, status: 401, reason: "authentication_required" };
  }
  if (request.method === "POST") {
    let csrfValid = false;
    try {
      csrfValid = await verifySessionCsrfToken(
        env, request.headers.get("Cookie"), request.headers.get("X-CSRF-Token")
      );
    } catch {
      return { allowed: false, status: 503, reason: "csrf_validation_unavailable" };
    }
    if (!csrfValid) return { allowed: false, status: 403, reason: "csrf_validation_failed" };
  }

  // RiRi 6.0 currently exposes a single verified owner principal. No implicit
  // editor/member grants exist: additional principals require explicit policy.
  const principal = { type: "owner", id: session.owner_id };
  const granted = principal.type === "owner" &&
    (options.permissions ?? ["agent_tasks:create", "agent_tasks:read", "agent_tasks:audit:read", "orchestrator:plans:create", "orchestrator:plans:advance", "agent_tasks:execute", "agent_registry:sync", "approvals:decide", "approvals:read", "approvals:request_patch", "approvals:execute_patch"]).includes(permission);
  if (!granted) return { allowed: false, status: 403, reason: "permission_denied" };
  return { allowed: true, principal, permission };
}
