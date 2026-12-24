import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";
import { PERMISSIONS, type Permission } from "./permissions";

export interface OwnerPermissionGrant {
  ownerId: string;
  permission: Permission;
  granted: boolean;
  grantedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

interface GrantRow {
  owner_id: string;
  permission: string;
  granted: number;
  granted_by: string | null;
  created_at: number;
  updated_at: number;
}
const KNOWN = new Set<string>(PERMISSIONS);

function mapGrant(row: GrantRow): OwnerPermissionGrant {
  if (!row || typeof row.owner_id !== "string" || !row.owner_id.trim() || row.owner_id.length > 128 ||
      typeof row.permission !== "string" || !KNOWN.has(row.permission) ||
      (row.granted !== 0 && row.granted !== 1) ||
      !(row.granted_by === null || (typeof row.granted_by === "string" && row.granted_by.trim())) ||
      !Number.isSafeInteger(row.created_at) || row.created_at < 0 ||
      !Number.isSafeInteger(row.updated_at) || row.updated_at < row.created_at) {
    throw new Error("Invalid owner permission grant record");
  }
  return { ownerId: row.owner_id, permission: row.permission as Permission,
    granted: row.granted === 1, grantedBy: row.granted_by,
    createdAt: row.created_at, updatedAt: row.updated_at };
}

/** Reads only persisted, known grants. An absent grant is never inferred. */
export class D1OwnerPermissionGrantRepository {
  constructor(private readonly db: D1DatabaseLike) {}

  async listForOwner(ownerId: string): Promise<OwnerPermissionGrant[]> {
    if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
      throw new Error("Invalid owner id");
    }
    const result = await this.db.prepare(
      "SELECT owner_id, permission, granted, granted_by, created_at, updated_at FROM owner_permission_grants WHERE owner_id = ? AND granted = 1 ORDER BY permission"
    ).bind(ownerId.trim()).all<GrantRow>();
    if (!result.success) throw new Error("Owner permission grants could not be loaded");
    return (result.results ?? []).map(mapGrant);
  }

  async replaceOwnerGrants(ownerId: string, permissions: readonly string[], actorId: string, now = Date.now()): Promise<void> {
    if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128 ||
        typeof actorId !== "string" || !actorId.trim() || actorId.length > 128 ||
        !Number.isSafeInteger(now) || now < 0 || !Array.isArray(permissions) ||
        permissions.some(permission => typeof permission !== "string" || !KNOWN.has(permission)) ||
        new Set(permissions).size !== permissions.length) {
      throw new Error("Invalid owner permission grant update");
    }
    // The write is intentionally exposed as a repository primitive only. The API
    // must add a separate MFA + approval-protected administrative operation before use.
    const rows = PERMISSIONS.map(permission => this.db.prepare(
      "INSERT INTO owner_permission_grants (owner_id, permission, granted, granted_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(owner_id, permission) DO UPDATE SET granted=excluded.granted, granted_by=excluded.granted_by, updated_at=excluded.updated_at"
    ).bind(ownerId.trim(), permission, permissions.includes(permission) ? 1 : 0, actorId.trim(), now, now));
    const results = await this.db.batch(rows);
    if (results.length !== rows.length || results.some(result => !result.success)) {
      throw new Error("Owner permission grant update failed");
    }
  }
}
