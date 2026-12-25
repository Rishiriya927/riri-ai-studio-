import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";
import { hashOwnerCredential } from "./d1-owner-auth-repositories";
import { PERMISSIONS } from "./permissions";

const OWNER_PERMISSIONS = PERMISSIONS.filter(permission =>
  permission !== "tasks:read:assigned" && permission !== "tasks:execute:assigned"
);
function validBootstrapSecret(value: string): boolean { return /^[A-Za-z0-9_-]{43}$/.test(value); }
function constantTimeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder(), a = encoder.encode(left), b = encoder.encode(right);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}
export interface FirstOwnerBootstrapInput {
  ownerId: string; credential: string; bootstrapToken: string; expectedBootstrapToken: string; now?: number;
}
/** Atomically claims the singleton slot, stores a PBKDF2 credential, grants owner permissions, and audits. */
export async function bootstrapFirstOwner(db: D1DatabaseLike, input: FirstOwnerBootstrapInput): Promise<boolean> {
  if (!input || typeof input.ownerId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.ownerId) ||
      typeof input.credential !== "string" || input.credential.length < 12 || input.credential.length > 1024 ||
      !validBootstrapSecret(input.expectedBootstrapToken) || !validBootstrapSecret(input.bootstrapToken) ||
      !constantTimeEqual(input.bootstrapToken, input.expectedBootstrapToken)) return false;
  const now = input.now ?? Date.now();
  if (!Number.isSafeInteger(now) || now < 0) return false;
  const credentialHash = await hashOwnerCredential(input.credential);
  const attemptId = crypto.randomUUID();
  const statements = [
    db.prepare("INSERT INTO owner_bootstrap_state (singleton_id, owner_id, attempt_id, completed_at) SELECT 1, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM owner_bootstrap_state) AND NOT EXISTS (SELECT 1 FROM owner_credentials)").bind(input.ownerId, attemptId, now),
    db.prepare("INSERT INTO owner_credentials (owner_id, credential_hash, enabled, created_at, updated_at) SELECT ?, ?, 1, ?, ? WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) AND NOT EXISTS (SELECT 1 FROM owner_credentials)").bind(input.ownerId, credentialHash, now, now, attemptId),
    ...OWNER_PERMISSIONS.map(permission => db.prepare("INSERT INTO owner_permission_grants (owner_id, permission, granted, granted_by, created_at, updated_at) SELECT ?, ?, 1, ?, ?, ? WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) AND EXISTS (SELECT 1 FROM owner_credentials WHERE owner_id = ? AND enabled = 1)").bind(input.ownerId, permission, input.ownerId, now, now, attemptId, input.ownerId)),
    // Deliberately collide with the singleton primary key if any grant is missing.
    // D1 batch transactions then roll back the credential, claim and partial grants together.
    db.prepare("INSERT INTO owner_bootstrap_state (singleton_id, owner_id, attempt_id, completed_at) SELECT 1, ?, ?, ? WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) AND (SELECT COUNT(*) FROM owner_permission_grants WHERE owner_id = ? AND granted = 1) != ?").bind(input.ownerId, attemptId, now, attemptId, input.ownerId, OWNER_PERMISSIONS.length),
    db.prepare("INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?, ?, 'owner.bootstrap.completed', 'owner', ?, ?, ? WHERE EXISTS (SELECT 1 FROM owner_bootstrap_state WHERE singleton_id = 1 AND attempt_id = ?) AND EXISTS (SELECT 1 FROM owner_credentials WHERE owner_id = ? AND enabled = 1)").bind(crypto.randomUUID(), input.ownerId, input.ownerId, JSON.stringify({method:"single-use-bootstrap",permissionCount:OWNER_PERMISSIONS.length}), new Date(now).toISOString(), attemptId, input.ownerId)
  ];
  const results = await db.batch(statements);
  if (results.length !== statements.length || results.some(result => !result.success)) throw new Error("First-owner bootstrap transaction failed");
  const grantResults = results.slice(2, 2 + OWNER_PERMISSIONS.length);
  return (results[0].meta?.changes ?? 0) === 1 &&
    (results[1].meta?.changes ?? 0) === 1 &&
    grantResults.length === OWNER_PERMISSIONS.length &&
    grantResults.every(result => (result.meta?.changes ?? 0) === 1) &&
    (results[results.length - 1].meta?.changes ?? 0) === 1;
}
