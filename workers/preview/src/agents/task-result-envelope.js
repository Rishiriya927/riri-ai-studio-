import { validateAgentResult } from "./agent-result.js";

const MAX_RESULT_BYTES = 24 * 1024;
const TASK_STATUS = Object.freeze({
  completed: "succeeded",
  partial: "running",
  blocked: "cancelled",
  failed: "failed"
});

export function createTaskResultEnvelope({ taskId, workflowId, agentId, result, recordedAt }) {
  const errors = [];
  const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
  if (typeof taskId !== "string" || !idPattern.test(taskId)) errors.push("invalid_task_id");
  if (typeof workflowId !== "string" || !idPattern.test(workflowId)) errors.push("invalid_workflow_id");
  if (typeof agentId !== "string" || !idPattern.test(agentId)) errors.push("invalid_agent_id");
  if (typeof recordedAt !== "string" || !Number.isFinite(Date.parse(recordedAt))) errors.push("invalid_recorded_at");
  const checked = validateAgentResult(result);
  if (!checked.ok) errors.push(...checked.errors);
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };

  const envelope = {
    schemaVersion: 1,
    taskId,
    workflowId,
    agentId,
    status: checked.value.status,
    taskStatus: TASK_STATUS[checked.value.status],
    result: checked.value,
    recordedAt
  };
  const serialized = JSON.stringify(envelope);
  if (new TextEncoder().encode(serialized).byteLength > MAX_RESULT_BYTES) {
    return { ok: false, errors: ["result_envelope_too_large"] };
  }
  return { ok: true, value: envelope, serialized };
}

export function parseTaskResultEnvelope(serialized) {
  if (typeof serialized !== "string" || new TextEncoder().encode(serialized).byteLength > MAX_RESULT_BYTES) {
    return { ok: false, error: "invalid_result_envelope" };
  }
  let value;
  try { value = JSON.parse(serialized); } catch { return { ok: false, error: "invalid_result_envelope" }; }
  if (!value || value.schemaVersion !== 1) return { ok: false, error: "unsupported_result_schema" };
  const created = createTaskResultEnvelope(value);
  if (!created.ok) return { ok: false, error: "invalid_result_envelope" };
  return { ok: true, value: created.value };
}
