import test from "node:test";
import assert from "node:assert/strict";
import { probeQaModel } from "../src/agents/qa-model-probe.js";

test("returns a minimal successful result for a valid preview model response", async () => {
  let callCount = 0;
  const env = { AI: { async run(model, request) {
    callCount++;
    assert.equal(model, "@cf/zai-org/glm-4.7-flash");
    assert.match(request.messages[1].content, /synthetic-example\.js/);
    return { response: JSON.stringify({
      summary: "Preview model returned a structured QA review.",
      risks: [],
      checks: ["Verify the model response schema."],
      questions: []
    }) };
  } } };
  const result = await probeQaModel(env);
  assert.equal(callCount, 1);
  assert.equal(result.ok, true);
  assert.equal(result.execution, "analysis_only");
  assert.equal(result.testsExecuted, false);
  assert.equal(result.checksReturned, 1);
  assert.equal(typeof result.durationMs, "number");
});

test("fails closed when the preview model binding is unavailable", async () => {
  await assert.rejects(() => probeQaModel({}), /workers_ai_binding_unavailable/);
});

test("fails closed when the model returns an invalid structured response", async () => {
  const env = { AI: { async run() { return { response: "not-json" }; } } };
  await assert.rejects(() => probeQaModel(env), /qa_model_invalid_json/);
});
