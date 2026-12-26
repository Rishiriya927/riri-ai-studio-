export interface D1QueueDatabase {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
    };
  };
  batch<T = unknown>(statements: unknown[]): Promise<Array<{ success: boolean; meta?: { changes?: number }; results?: T[] }>>;
}
export interface ClaimedTask {
  id: string; project_id: string; agent_id: string; objective: string;
  attempt_count: number; max_attempts: number; claim_token: string; lease_expires_at: string;
}
const safeId = (value: string) => typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value);
const iso = (value: number) => new Date(value).toISOString();

export class D1TaskQueue {
  constructor(private readonly db: D1QueueDatabase, private readonly leaseMs = 60_000) {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 5_000 || leaseMs > 15 * 60_000) throw new Error("Lease duration must be between 5 seconds and 15 minutes.");
  }

  async claimNext(input: { projectId: string; actorId: string; nowMs?: number; agentIds: readonly string[] }): Promise<ClaimedTask | null> {
    const { projectId, actorId, agentIds } = input;
    const nowMs = input.nowMs ?? Date.now();
    if (!safeId(projectId) || !actorId.trim() || actorId.length > 128) throw new Error("A valid project and actor are required.");
    if (!agentIds.length || agentIds.length > 3 || agentIds.some(id => !["project-planner","github-developer","cloudflare-devops"].includes(id))) throw new Error("Agent allowlist is invalid.");
    if (!Number.isFinite(nowMs)) throw new Error("Invalid queue clock.");
    const claimToken = crypto.randomUUID();
    const now = iso(nowMs), expires = iso(nowMs + this.leaseMs);
    const placeholders = agentIds.map(() => "?").join(",");
    const claim = this.db.prepare(`
      UPDATE agent_tasks
      SET status='running', attempt_count=attempt_count+1, claim_token=?,
          lease_expires_at=?, started_at=COALESCE(started_at, ?), updated_at=?
      WHERE id=(
        SELECT id FROM agent_tasks
        WHERE status='queued' AND project_id=? AND agent_id IN (${placeholders})
          AND attempt_count < max_attempts
        ORDER BY created_at, id LIMIT 1
      )
      AND status='queued' AND project_id=? AND attempt_count < max_attempts
      RETURNING id, project_id, agent_id, objective, attempt_count, max_attempts, claim_token, lease_expires_at
    `).bind(claimToken, expires, now, now, projectId, ...agentIds, projectId);
    const result = await claim.first<ClaimedTask>();
    if (!result) return null;
    if (result.project_id !== projectId || result.claim_token !== claimToken) throw new Error("Queue claim scope verification failed.");
    const audit = await this.db.prepare(
      "INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,detail_json) VALUES (?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), actorId, "task.claimed", "agent_task", result.id,
      JSON.stringify({ projectId, agentId: result.agent_id, attempt: result.attempt_count, leaseExpiresAt: result.lease_expires_at })).run();
    if (!audit.success || (audit.meta?.changes ?? 0) !== 1) throw new Error("Task claim audit could not be persisted.");
    return result;
  }

  async complete(input: { taskId: string; claimToken: string; actorId: string; projectId: string; result: unknown; nowMs?: number }): Promise<boolean> {
    if (!safeId(input.taskId) || !safeId(input.projectId) || !input.claimToken.trim() || !input.actorId.trim()) throw new Error("Invalid task completion identity.");
    const now = iso(input.nowMs ?? Date.now());
    const resultJson = JSON.stringify(input.result);
    if (!resultJson || resultJson.length > 256_000) throw new Error("Task result exceeds the storage limit.");
    const batch = await this.db.batch([
      this.db.prepare("UPDATE agent_tasks SET status='succeeded', result_json=?, claim_token=NULL, lease_expires_at=NULL, completed_at=?, updated_at=? WHERE id=? AND project_id=? AND status='running' AND claim_token=? AND lease_expires_at>?")
        .bind(resultJson, now, now, input.taskId, input.projectId, input.claimToken, now),
      this.db.prepare("INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,detail_json) SELECT ?,?,'task.completed','agent_task',?,? WHERE changes()=1")
        .bind(crypto.randomUUID(), input.actorId, input.taskId, JSON.stringify({ projectId: input.projectId }))
    ]);
    return (batch[0]?.meta?.changes ?? 0) === 1 && (batch[1]?.meta?.changes ?? 0) === 1;
  }

  async fail(input: { taskId: string; claimToken: string; actorId: string; projectId: string; errorCode: string; retryable: boolean; nowMs?: number }): Promise<"retry_queued" | "failed" | "lease_lost"> {
    if (!safeId(input.taskId) || !safeId(input.projectId) || !input.claimToken.trim() || !input.actorId.trim()) throw new Error("Invalid task failure identity.");
    const now = iso(input.nowMs ?? Date.now());
    const errorCode = input.errorCode.replace(/[^a-z0-9_.-]/gi, "_").slice(0, 80) || "task_failed";
    const nextStatus = input.retryable ? "queued" : "failed";
    const update = this.db.prepare(`
      UPDATE agent_tasks SET
        status=CASE WHEN ?='queued' AND attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
        last_error=?, claim_token=NULL, lease_expires_at=NULL,
        completed_at=CASE WHEN ?='failed' OR attempt_count >= max_attempts THEN ? ELSE NULL END,
        updated_at=?
      WHERE id=? AND project_id=? AND status='running' AND claim_token=? AND lease_expires_at>?
      RETURNING status
    `).bind(nextStatus, errorCode, nextStatus, now, now, input.taskId, input.projectId, input.claimToken, now);
    const row = await update.first<{status:string}>();
    if (!row) return "lease_lost";
    const audit = await this.db.prepare(
      "INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,detail_json) VALUES (?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), input.actorId, row.status === "queued" ? "task.retry_queued" : "task.failed",
      "agent_task", input.taskId, JSON.stringify({ projectId: input.projectId, errorCode })).run();
    if (!audit.success || (audit.meta?.changes ?? 0) !== 1) throw new Error("Task failure audit could not be persisted.");
    return row.status === "queued" ? "retry_queued" : "failed";
  }

  async recoverExpired(nowMs = Date.now()): Promise<number> {
    if (!Number.isFinite(nowMs)) throw new Error("Invalid queue clock.");
    const now = iso(nowMs);
    const results = await this.db.batch([
      this.db.prepare(`
        UPDATE agent_tasks SET
          status=CASE WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
          last_error='lease_expired', claim_token=NULL, lease_expires_at=NULL,
          completed_at=CASE WHEN attempt_count >= max_attempts THEN ? ELSE NULL END,
          updated_at=?
        WHERE status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at<=?
      `).bind(now, now, now),
      this.db.prepare(`
        INSERT INTO audit_logs (id,actor_id,action,target_type,target_id,detail_json)
        SELECT lower(hex(randomblob(16))), 'system:queue-worker', 'task.lease_recovered',
          'agent_task', id, json_object('projectId',project_id,'status',status,'attempt',attempt_count)
        FROM agent_tasks WHERE last_error='lease_expired' AND updated_at=?
      `).bind(now)
    ]);
    if (!results[0]?.success || !results[1]?.success) throw new Error("Lease recovery audit failed.");
    return results[0].meta?.changes ?? 0;
  }
}
