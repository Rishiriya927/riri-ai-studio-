import { validateDevOpsAssignment } from "./devops-team.js";

const MAX_RUNTIME_MS = 20_000;
const MAX_EVIDENCE_ITEMS = 20;

// Only explicitly injected provider adapters can perform read operations.
// The runner has no network, credential, deployment or database-write logic.
export async function runDevOpsAssignment({ assignment, adapters, timeoutMs = 10_000 } = {}) {
  const checked = validateDevOpsAssignment(assignment);
  if (!checked.ok) return { ok: false, status: 400, error: checked.error };
  if (!adapters || typeof adapters !== "object" ||
      typeof adapters[checked.value.agentId] !== "object" ||
      typeof adapters[checked.value.agentId][checked.value.action] !== "function") {
    return { ok: false, status: 409, error: "provider_adapter_not_configured" };
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_RUNTIME_MS) {
    return { ok: false, status: 400, error: "invalid_timeout" };
  }

  let timer;
  const controller = new AbortController();
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("timeout"));
      }, timeoutMs);
    });
    const raw = await Promise.race([
      Promise.resolve().then(() => adapters[checked.value.agentId][checked.value.action](
        Object.freeze({ objective: checked.value.objective, mode: "read_only", signal: controller.signal })
      )),
      timeout
    ]);
    if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
        !["completed", "partial", "unavailable", "failed"].includes(raw.status) ||
        typeof raw.summary !== "string" || raw.summary.length > 2000 ||
        !Array.isArray(raw.evidence) || raw.evidence.length > MAX_EVIDENCE_ITEMS ||
        raw.evidence.some(item => !item || typeof item.reference !== "string" || item.reference.length > 500)) {
      return { ok: false, status: 502, error: "invalid_provider_result" };
    }
    return {
      ok: true,
      status: 200,
      result: {
        agentId: checked.value.agentId,
        action: checked.value.action,
        status: raw.status,
        summary: raw.summary,
        evidence: raw.evidence.map(item => ({ reference: item.reference }))
      }
    };
  } catch (error) {
    return { ok: false, status: 502, error: error?.message === "timeout" ? "provider_timeout" : "provider_failed" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function runDevOpsCheckPlan({ plan, adapters, timeoutMs = 10_000 } = {}) {
  if (!plan || plan.mode !== "read_only" || plan.branch !== "riri-6.0-development" ||
      !Array.isArray(plan.assignments) || plan.assignments.length < 1 || plan.assignments.length > 10) {
    return { ok: false, error: "invalid_check_plan" };
  }
  const results = [];
  for (const assignment of plan.assignments) {
    const result = await runDevOpsAssignment({ assignment, adapters, timeoutMs });
    results.push(result.ok ? result.result : {
      agentId: assignment?.agentId ?? "unknown",
      action: assignment?.action ?? "unknown",
      status: result.error === "provider_adapter_not_configured" ? "unavailable" : "failed",
      summary: result.error,
      evidence: []
    });
  }
  return { ok: true, results, completed: results.filter(item => item.status === "completed").length };
}
