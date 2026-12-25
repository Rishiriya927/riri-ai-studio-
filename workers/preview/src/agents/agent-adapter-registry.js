import { AGENTS } from "./registry.js";
import { validateTaskRequest } from "./task-contract.js";
import { validateAgentResult } from "./agent-result.js";

const AGENT_IDS = new Set(AGENTS.map(agent => agent.id));
const MAX_RUNTIME_MS = 30_000;

export function resolveAgentAdapter(adapters, agentId) {
  if (!AGENT_IDS.has(agentId)) return { ok: false, error: "unknown_agent" };
  if (!adapters || typeof adapters !== "object" || typeof adapters[agentId] !== "function") {
    return { ok: false, error: "adapter_not_configured" };
  }
  return { ok: true, adapter: adapters[agentId] };
}

// Adapters are injected by trusted server code. This module never discovers tools,
// grants permissions, or performs external side effects on its own.
export async function executeAgentAdapter({ adapters, task, context = {}, timeoutMs = 10_000 }) {
  const checked = validateTaskRequest(task);
  if (!checked.ok) return { ok: false, status: 400, error: "invalid_task", details: checked.errors };
  const resolved = resolveAgentAdapter(adapters, checked.value.agentId);
  if (!resolved.ok) return { ok: false, status: 409, error: resolved.error };
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_RUNTIME_MS) {
    return { ok: false, status: 400, error: "invalid_timeout" };
  }

  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("adapter_timeout")), timeoutMs);
    });
    const raw = await Promise.race([
      Promise.resolve().then(() => resolved.adapter(Object.freeze({
        agentId: checked.value.agentId,
        operationId: checked.value.operationId,
        actionType: checked.value.actionType,
        requiresApproval: checked.value.requiresApproval,
        objective: checked.value.objective,
        input: checked.value.input,
        context
      }))),
      timeout
    ]);
    const result = validateAgentResult(raw);
    if (!result.ok) return { ok: false, status: 502, error: "invalid_agent_result", details: result.errors };
    return { ok: true, status: 200, result: result.value };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error: error?.message === "adapter_timeout" ? "adapter_timeout" : "adapter_failed"
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
