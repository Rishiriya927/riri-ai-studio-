// Pure task contract helpers. No database writes, model calls, or side effects here.
import { AGENTS } from "./registry.js";

const AGENT_IDS = new Set(AGENTS.map(agent => agent.id));
const TASK_STATES = new Set(["queued", "running", "succeeded", "failed", "cancelled"]);
const MAX_OBJECTIVE_LENGTH = 4000;
const MAX_INPUT_BYTES = 32 * 1024;
const MAX_IDEMPOTENCY_LENGTH = 128;

export function validateTaskRequest(value) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["body_must_be_object"] };
  }

  const { agentId, objective, input = {}, idempotencyKey, projectId = null } = value;
  if (typeof agentId !== "string" || !AGENT_IDS.has(agentId)) errors.push("unknown_agent");
  if (typeof objective !== "string" || !objective.trim() || objective.length > MAX_OBJECTIVE_LENGTH) {
    errors.push("invalid_objective");
  }
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > MAX_IDEMPOTENCY_LENGTH) {
    errors.push("invalid_idempotency_key");
  }
  if (projectId !== null && (typeof projectId !== "string" || projectId.length > 128)) errors.push("invalid_project_id");
  if (!input || typeof input !== "object" || Array.isArray(input)) errors.push("input_must_be_object");
  else if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_INPUT_BYTES) errors.push("input_too_large");

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      agentId,
      objective: objective.trim(),
      input,
      idempotencyKey: idempotencyKey.trim(),
      projectId
    }
  };
}

export function canTransitionTask(from, to) {
  if (!TASK_STATES.has(from) || !TASK_STATES.has(to)) return false;
  const allowed = {
    queued: ["running", "cancelled"],
    running: ["succeeded", "failed", "queued", "cancelled"],
    succeeded: [],
    failed: ["queued"],
    cancelled: []
  };
  return allowed[from].includes(to);
}

export function taskRequiresApproval(actionType) {
  return new Set([
    "deploy",
    "merge",
    "migration_apply",
    "data_write",
    "data_delete",
    "secret_changes",
    "credential_rotation",
    "provider_spending",
    "external_publish",
    "production_changes"
  ]).has(actionType);
}

export const TASK_LIMITS = Object.freeze({
  objectiveCharacters: MAX_OBJECTIVE_LENGTH,
  inputBytes: MAX_INPUT_BYTES,
  idempotencyKeyCharacters: MAX_IDEMPOTENCY_LENGTH,
  maxAttempts: 3
});
