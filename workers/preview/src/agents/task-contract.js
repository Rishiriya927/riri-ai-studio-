import { AGENTS } from "./registry.js";

const AGENT_BY_ID = new Map(AGENTS.map(agent => [agent.id, agent]));
const TASK_STATES = new Set(["queued", "running", "succeeded", "failed", "cancelled"]);
const MAX_OBJECTIVE_LENGTH = 4000;
const MAX_INPUT_BYTES = 32 * 1024;
const MAX_IDEMPOTENCY_LENGTH = 128;

function validateSchemaValue(value, schema, path, errors) {
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) { errors.push("agent_input_invalid_type:" + path); return; }
    for (const key of schema.required ?? []) if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push("agent_input_missing_required:" + path + "." + key);
    if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!Object.prototype.hasOwnProperty.call(schema.properties ?? {}, key)) errors.push("agent_input_unknown_property:" + path + "." + key);
    for (const [key, child] of Object.entries(schema.properties ?? {})) if (Object.prototype.hasOwnProperty.call(value, key)) validateSchemaValue(value[key], child, path + "." + key, errors);
    return;
  }
  if (schema.type === "string") {
    if (typeof value !== "string") errors.push("agent_input_invalid_type:" + path);
    else if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) errors.push("agent_input_too_long:" + path);
    return;
  }
  if (schema.type === "boolean") { if (typeof value !== "boolean") errors.push("agent_input_invalid_type:" + path); return; }
  if (schema.type === "integer") {
    if (!Number.isInteger(value)) errors.push("agent_input_invalid_type:" + path);
    else if (Number.isFinite(schema.minimum) && value < schema.minimum) errors.push("agent_input_below_minimum:" + path);
    return;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) { errors.push("agent_input_invalid_type:" + path); return; }
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) errors.push("agent_input_too_many_items:" + path);
    for (let i = 0; i < value.length; i++) validateSchemaValue(value[i], schema.items ?? {}, path + "[" + i + "]", errors);
  }
}

export function validateTaskRequest(value) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, errors: ["body_must_be_object"] };
  const { agentId, objective, input = {}, idempotencyKey, projectId = null } = value;
  const agent = typeof agentId === "string" ? AGENT_BY_ID.get(agentId) : null;
  if (!agent) errors.push("unknown_agent");
  if (typeof objective !== "string" || !objective.trim() || objective.length > MAX_OBJECTIVE_LENGTH) errors.push("invalid_objective");
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > MAX_IDEMPOTENCY_LENGTH) errors.push("invalid_idempotency_key");
  if (projectId !== null && (typeof projectId !== "string" || projectId.length > 128)) errors.push("invalid_project_id");
  if (!input || typeof input !== "object" || Array.isArray(input)) errors.push("input_must_be_object");
  else {
    try {
      if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_INPUT_BYTES) errors.push("input_too_large");
      else if (agent) validateSchemaValue(input, agent.inputSchema, "input", errors);
    } catch { errors.push("input_not_serializable"); }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { agentId, objective: objective.trim(), input, idempotencyKey: idempotencyKey.trim(), projectId } };
}

export function canTransitionTask(from, to) {
  if (!TASK_STATES.has(from) || !TASK_STATES.has(to)) return false;
  const allowed = { queued: ["running", "cancelled"], running: ["succeeded", "failed", "queued", "cancelled"], succeeded: [], failed: ["queued"], cancelled: [] };
  return allowed[from].includes(to);
}

export function taskRequiresApproval(actionType) {
  return new Set(["deploy", "merge", "migration_apply", "data_write", "data_delete", "secret_changes", "credential_rotation", "provider_spending", "external_publish", "production_changes"]).has(actionType);
}

export const TASK_LIMITS = Object.freeze({ objectiveCharacters: MAX_OBJECTIVE_LENGTH, inputBytes: MAX_INPUT_BYTES, idempotencyKeyCharacters: MAX_IDEMPOTENCY_LENGTH, maxAttempts: 3 });
