// Narrow, non-executing QA analysis agent.
// It produces a review plan only; it does not run tests, access repositories, or mutate systems.
const MODEL = "@cf/zai-org/glm-4.7-flash";
const MAX_PROMPT_CHARS = 12000;

function safeText(value, max = 4000) {
  if (typeof value !== "string") return "";
  return value.slice(0, max);
}

function parseModelText(result) {
  const text = result?.response ?? result?.choices?.[0]?.message?.content ?? result?.output_text;
  if (typeof text !== "string" || !text.trim()) throw new Error("qa_model_empty_response");
  const trimmed = text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("qa_model_invalid_json");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("qa_model_invalid_shape");
  const summary = safeText(parsed.summary, 1200);
  const risks = Array.isArray(parsed.risks) ? parsed.risks.slice(0, 8).map(item => safeText(item, 400)).filter(Boolean) : [];
  const checks = Array.isArray(parsed.checks) ? parsed.checks.slice(0, 10).map(item => safeText(item, 400)).filter(Boolean) : [];
  const questions = Array.isArray(parsed.questions) ? parsed.questions.slice(0, 5).map(item => safeText(item, 300)).filter(Boolean) : [];
  if (!summary || checks.length === 0) throw new Error("qa_model_missing_required_fields");
  return { summary, risks, checks, questions, execution: "analysis_only", testsExecuted: false };
}

export async function runQaAnalysis(env, task) {
  if (!env?.AI || typeof env.AI.run !== "function") throw new Error("workers_ai_binding_unavailable");
  const objective = safeText(task?.objective, 4000);
  const input = task?.input && typeof task.input === "object" && !Array.isArray(task.input)
    ? JSON.stringify(task.input).slice(0, 6000)
    : "{}";
  if (!objective.trim()) throw new TypeError("qa_objective_required");

  const prompt = [
    "Review this software task as a cautious QA engineer.",
    "Return ONLY valid JSON with keys summary (string), risks (string array), checks (string array), questions (string array).",
    "Do not claim to have run tests or inspected files. You only have the supplied task description.",
    "Never suggest production changes, secret disclosure, external publishing, or destructive operations.",
    "Keep checks concrete and verifiable. If context is missing, put it in questions.",
    "Task objective:", objective,
    "Task input JSON:", input
  ].join("\n");
  if (prompt.length > MAX_PROMPT_CHARS) throw new RangeError("qa_prompt_too_large");

  const result = await env.AI.run(MODEL, {
    messages: [
      { role: "system", content: "You are RiRi 6.0 QA Agent. Be precise, cautious, and evidence-oriented." },
      { role: "user", content: prompt }
    ],
    max_tokens: 1200,
    temperature: 0.1
  });
  return {
    model: MODEL,
    result: parseModelText(result)
  };
}
