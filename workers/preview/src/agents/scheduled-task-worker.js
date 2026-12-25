import { consumeRiRiAgentTaskBatch } from "./runtime-adapters.js";

const PROJECT_ID = "riri-6";
const MAX_SCHEDULED_BATCH_SIZE = 2;

// Background execution is a separately opt-in capability. It is limited to
// read-only operations, one explicitly owned project, and a tiny batch.
export async function runScheduledAgentTaskBatch(env, {
  consumeBatch = consumeRiRiAgentTaskBatch,
  batchSize = MAX_SCHEDULED_BATCH_SIZE
} = {}) {
  if (env?.AGENT_SCHEDULED_EXECUTION_ENABLED !== "true") {
    return { ok: true, state: "disabled", reason: "scheduled_execution_not_enabled" };
  }
  if (env?.AGENT_READONLY_EXECUTION_ENABLED !== "true") {
    return { ok: true, state: "disabled", reason: "readonly_execution_not_enabled" };
  }
  if (!env?.RIRI6_DB || typeof env?.OWNER_ID !== "string" || !env.OWNER_ID.trim() ||
      env.OWNER_ID.length > 128) {
    return { ok: false, state: "blocked", error: "scheduled_execution_configuration_unavailable" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_SCHEDULED_BATCH_SIZE) {
    return { ok: false, state: "blocked", error: "invalid_scheduled_batch_size" };
  }

  let ownerProject;
  try {
    ownerProject = await env.RIRI6_DB.prepare(
      "SELECT 1 AS allowed FROM project_owners WHERE project_id=?1 AND owner_id=?2 AND role='owner' LIMIT 1"
    ).bind(PROJECT_ID, env.OWNER_ID).first();
  } catch {
    return { ok: false, state: "blocked", error: "scheduled_project_access_unavailable" };
  }
  if (ownerProject?.allowed !== 1) {
    return { ok: false, state: "blocked", error: "scheduled_project_owner_required" };
  }

  try {
    const result = await consumeBatch({
      env,
      actorId: env.OWNER_ID,
      projectId: PROJECT_ID,
      batchSize
    });
    return {
      ...result,
      state: result?.ok === true ? "completed" : "partial",
      processedCount: Number.isInteger(result?.processedCount) ? result.processedCount : 0,
      executionMode: "scheduled_readonly"
    };
  } catch {
    return { ok: false, state: "failed", error: "scheduled_task_batch_failed", processedCount: 0 };
  }
}
