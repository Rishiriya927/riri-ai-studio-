/**
 * Server-only principal and deny-by-default permission policy.
 * Principals must be built from verified server identity and persisted grants.
 * Never deserialize a Principal from request JSON.
 */
export const PERMISSIONS = [
  "owner:read", "owner:write", "approval:decide", "audit:read",
  "media:read", "media:write", "clients:read", "clients:write",
  "channels:read", "channels:write", "tasks:read", "tasks:submit",
  "provider:use", "tasks:read:assigned", "tasks:execute:assigned",
] as const;

export type Permission = typeof PERMISSIONS[number];
export type PrincipalKind = "owner" | "agent";

export interface VerifiedPrincipal {
  subjectId: string;
  kind: PrincipalKind;
  /** Server-loaded grants only; never sourced from a request body. */
  permissions: readonly string[];
  /** True only after server-side MFA verification for this session. */
  mfaVerified: boolean;
}

const KNOWN = new Set<string>(PERMISSIONS);
const OWNER = new Set<string>([
  "owner:read", "owner:write", "approval:decide", "audit:read",
  "media:read", "media:write", "clients:read", "clients:write",
  "channels:read", "channels:write", "tasks:read", "tasks:submit", "provider:use",
]);
const AGENT = new Set<string>(["tasks:read:assigned", "tasks:execute:assigned"]);

/** Missing, malformed, unknown, ungranted, or role-incompatible permissions deny. */
export function isAuthorized(principal: VerifiedPrincipal | null | undefined, required: string): boolean {
  if (!principal || typeof principal !== "object") return false;
  if (typeof principal.subjectId !== "string" || !principal.subjectId.trim()) return false;
  if (principal.kind !== "owner" && principal.kind !== "agent") return false;
  if (!Array.isArray(principal.permissions) || typeof principal.mfaVerified !== "boolean") return false;
  if (!KNOWN.has(required) || principal.permissions.some(p => typeof p !== "string" || !KNOWN.has(p))) return false;
  const rolePermissions = principal.kind === "owner" ? OWNER : AGENT;
  if (!rolePermissions.has(required) || !principal.permissions.includes(required)) return false;
  if (principal.kind === "owner" && principal.mfaVerified !== true) return false;
  return true;
}

export function requirePermission(
  principal: VerifiedPrincipal | null | undefined,
  required: string,
): asserts principal is VerifiedPrincipal {
  if (!isAuthorized(principal, required)) throw new Error("Forbidden");
}
