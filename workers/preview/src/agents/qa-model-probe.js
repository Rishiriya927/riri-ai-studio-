import { runQaAnalysis } from "./qa-agent.js";

// Explicit operator-invoked smoke test for the preview Workers AI binding.
// Never call this during Worker startup or from a public HTTP route.
export async function probeQaModel(env) {
  const startedAt = Date.now();
  const output = await runQaAnalysis(env, {
    objective: "Check that the configured preview QA model can return a structured review.",
    input: {
      changedFiles: ["probe/synthetic-example.js"],
      acceptanceCriteria: [
        "Return a concise summary.",
        "Return at least one concrete verification check.",
        "Do not claim tests were executed."
      ]
    }
  });

  if (output.result.execution !== "analysis_only" || output.result.testsExecuted !== false) {
    throw new Error("qa_model_probe_contract_failed");
  }
  return {
    ok: true,
    model: output.model,
    execution: output.result.execution,
    testsExecuted: output.result.testsExecuted,
    checksReturned: output.result.checks.length,
    durationMs: Math.max(0, Date.now() - startedAt)
  };
}
