import { createPasswordHash } from "./password.js";

const OWNER_PERMISSIONS = [
  "owner:read", "owner:write", "approval:decide", "audit:read",
  "media:read", "media:write", "clients:read", "clients:write",
  "channels:read", "channels:write", "tasks:read", "tasks:submit", "provider:use"
];

function validBootstrapSecret(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

/**
 * Atomically claims the singleton bootstrap slot, stores a PBKDF2 credential,
 * grants the canonical owner permissions, and writes an audit event.
 * D1 batch is transactional: the deliberate singleton collision rolls back
 * the entire batch if any permission grant is missing.
 */
export async function bootstrapFirstOwner(env, input) {
  const ownerId = env?.OWNER_ID;
  const expectedBootstrapToken = env?.OWNER_BOOTSTRAP_TOKEN;
  const bootstrapToken = input?.bootstrapToken;
  const password = input?.password;

  if (!env?.RIRI6_DB ||
      typeof ownerId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(ownerId) ||
      !validBootstrapSecret(expectedBootstrapToken) ||
      !validBootstrapSecret(bootstrapToken) ||
      !constantTimeEqual(bootstrapToken, expectedBootstrapToken) ||
      typeof password !== "string" || password.length < 12 || password.length > 1024) {
    return false;
  }

  const now = Date.now();
  const attemptId = crypto.randomUUID();
  const credentialHash = await createPasswordHash(password);
  const statements = [
    env.RIRI6_DB.prepare(
      "INSERT INTO owner_bootstrap_state (singleton_id, owner_id, attempt_id, completed_at) " +
      "SELECT 1, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM owner_bootstrap_state) " +
      "AND NOT EXISTS (SELECT 1 FROM owner_credentials)"
    ).bind(ownerId, attemptId, now),

    env.RIRI6_DB.prepare(
      "INSERT INTO owner_credentials (owner_id, credential_hash, enabled, created_at, updated_at) " +
      "SELECT ?, ?, 1, ?, ? WHERE EXISTS " +
      "(SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) " +
      "AND NOT EXISTS (SELECT 1 FROM owner_credentials)"
    ).bind(ownerId, credentialHash, now, now, attemptId),

    ...OWNER_PERMISSIONS.map(permission => env.RIRI6_DB.prepare(
      "INSERT INTO owner_permission_grants " +
      "(owner_id, permission, granted, granted_by, created_at, updated_at) " +
      "SELECT ?, ?, 1, ?, ?, ? WHERE EXISTS " +
      "(SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) " +
      "AND EXISTS (SELECT 1 FROM owner_credentials WHERE owner_id = ? AND enabled = 1)"
    ).bind(ownerId, permission, ownerId, now, now, attemptId, ownerId)),

    env.RIRI6_DB.prepare(
      "INSERT INTO owner_bootstrap_state (singleton_id, owner_id, attempt_id, completed_at) " +
      "SELECT 1, ?, ?, ? WHERE EXISTS " +
      "(SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) " +
      "AND (SELECT COUNT(*) FROM owner_permission_grants WHERE owner_id = ? AND granted = 1) != ?"
    ).bind(ownerId, attemptId, now, attemptId, ownerId, OWNER_PERMISSIONS.length),

    env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) " +
      "SELECT ?, ?, 'owner.bootstrap.completed', 'owner', ?, ?, ? WHERE EXISTS " +
      "(SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) " +
      "AND EXISTS (SELECT 1 FROM owner_credentials WHERE owner_id = ? AND enabled = 1)"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      ownerId,
      JSON.stringify({ method: "single-use-bootstrap", permissionCount: OWNER_PERMISSIONS.length }),
      new Date(now).toISOString(),
      attemptId,
      ownerId
    )
  ];

  const results = await env.RIRI6_DB.batch(statements);
  if (!Array.isArray(results) || results.length !== statements.length ||
      results.some(result => result?.success !== true)) {
    throw new Error("first_owner_bootstrap_transaction_failed");
  }

  const grantResults = results.slice(2, 2 + OWNER_PERMISSIONS.length);
  return (results[0].meta?.changes ?? 0) === 1 &&
    (results[1].meta?.changes ?? 0) === 1 &&
    grantResults.length === OWNER_PERMISSIONS.length &&
    grantResults.every(result => (result.meta?.changes ?? 0) === 1) &&
    (results[results.length - 1].meta?.changes ?? 0) === 1;
}
