import { createPasswordHash } from "./password.js";

const OWNER_PERMISSIONS = [
  "owner:read", "owner:write", "approval:decide", "audit:read",
  "media:read", "media:write", "clients:read", "clients:write",
  "channels:read", "channels:write", "tasks:read", "tasks:submit", "provider:use"
];

function equalSecret(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = new TextEncoder().encode(left), b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Single-use bootstrap. D1 batch executes transactionally; the sentinel insert
// deliberately violates the singleton key if any required grant is missing.
export async function bootstrapFirstOwner(env, { bootstrapToken, password }) {
  const ownerId = env?.OWNER_ID;
  const expected = env?.OWNER_BOOTSTRAP_TOKEN;
  if (!env?.RIRI6_DB || typeof ownerId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(ownerId) ||
      typeof expected !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(expected) ||
      typeof bootstrapToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(bootstrapToken) ||
      !equalSecret(bootstrapToken, expected) ||
      typeof password !== "string" || password.length < 12 || password.length > 1024) {
    return false;
  }

  const now = Date.now();
  const attemptId = crypto.randomUUID();
  const credentialHash = await createPasswordHash(password);
  const statements = [
    env.RIRI6_DB.prepare(
      "INSERT INTO owner_bootstrap_state (singleton_id, owner_id, attempt_id, completed_at) SELECT 1, ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM owner_bootstrap_state) AND NOT EXISTS (SELECT 1 FROM owner_credentials)"
    ).bind(ownerId, attemptId, now),
    env.RIRI6_DB.prepare(
      "INSERT INTO owner_credentials (owner_id, credential_hash, enabled, created_at, updated_at) SELECT ?1, ?2, 1, ?3, ?3 WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?4) AND NOT EXISTS (SELECT 1 FROM owner_credentials)"
    ).bind(ownerId, credentialHash, now, attemptId),
    ...OWNER_PERMISSIONS.map(permission => env.RIRI6_DB.prepare(
      "INSERT INTO owner_permission_grants (owner_id, permission, granted, granted_by, created_at, updated_at) SELECT ?1, ?2, 1, ?1, ?3, ?3 WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?4) AND EXISTS (SELECT 1 FROM owner_credentials WHERE owner_id = ?1 AND enabled = 1)"
    ).bind(ownerId, permission, now, attemptId)),
    env.RIRI6_DB.prepare(
      "INSERT INTO owner_bootstrap_state (singleton_id, owner_id, attempt_id, completed_at) SELECT 1, ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?2) AND (SELECT COUNT(*) FROM owner_permission_grants WHERE owner_id = ?1 AND granted = 1) != ?4"
    ).bind(ownerId, attemptId, now, OWNER_PERMISSIONS.length),
    env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?1, ?2, 'owner.bootstrap.completed', 'owner', ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?5) AND EXISTS (SELECT 1 FROM owner_credentials WHERE owner_id = ?2 AND enabled = 1)"
    ).bind(crypto.randomUUID(), ownerId, JSON.stringify({ method: "single-use-bootstrap", permissionCount: OWNER_PERMISSIONS.length }), new Date(now).toISOString(), attemptId)
  ];

  const results = await env.RIRI6_DB.batch(statements);
  if (!Array.isArray(results) || results.length !== statements.length ||
      results.some(result => result?.success !== true)) throw new Error("owner_bootstrap_transaction_failed");
  return (results[0].meta?.changes ?? 0) === 1 &&
    (results[1].meta?.changes ?? 0) === 1 &&
    results.slice(2, 2 + OWNER_PERMISSIONS.length).every(result => (result.meta?.changes ?? 0) === 1) &&
    (results[results.length - 1].meta?.changes ?? 0) === 1;
}
