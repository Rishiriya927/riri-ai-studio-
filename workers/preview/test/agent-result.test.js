import test from "node:test";
import assert from "node:assert/strict";
import { validateAgentResult } from "../src/agents/agent-result.js";

test("accepts completed results only when evidence is attached", () => {
  const result = validateAgentResult({
    status: "completed",
    summary: "Unit tests passed.",
    evidence: [{ kind: "test", reference: "run:51116006208" }],
    testRunIds: ["51116006208"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.evidence.length, 1);
});

test("rejects a completion claim without evidence", () => {
  const result = validateAgentResult({ status: "completed", summary: "All done.", evidence: [] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("completed_requires_evidence"));
});

test("rejects malformed evidence and unknown fields", () => {
  const result = validateAgentResult({
    status: "partial",
    summary: "Some checks remain.",
    evidence: [{ kind: "guess", reference: "bad reference", extra: true }],
    surprise: "yes"
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("invalid_evidence_kind:0"));
  assert.ok(result.errors.includes("invalid_evidence_reference:0"));
  assert.ok(result.errors.includes("unknown_evidence_field:0"));
  assert.ok(result.errors.includes("unknown_result_field:surprise"));
});

test("requires a reason for failed results and bounds test run IDs", () => {
  const failed = validateAgentResult({ status: "failed", summary: "Could not finish.", evidence: [] });
  assert.ok(failed.errors.includes("failed_requires_reason"));
  const invalid = validateAgentResult({
    status: "partial",
    summary: "Waiting for CI.",
    evidence: [],
    testRunIds: ["not valid"]
  });
  assert.ok(invalid.errors.includes("invalid_test_run_ids"));
});

test("normalizes accepted output and rejects non-object input", () => {
  assert.deepEqual(validateAgentResult(null), { ok: false, errors: ["result_must_be_object"] });
  const result = validateAgentResult({
    status: "blocked",
    summary: " Needs owner approval. ",
    evidence: [],
    blockedReason: " Approval gate."
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.summary, "Needs owner approval.");
  assert.equal(result.value.blockedReason, "Approval gate.");
});


test("accepts a bounded draft patch as a nonterminal result", () => {
  const result = validateAgentResult({ status: "partial", summary: "Patch draft awaits owner review.", evidence: [], patchDraft: { patch: "diff --git a/workers/preview/src/example.js b/workers/preview/src/example.js\\n", filesChanged: ["workers/preview/src/example.js"] } });
  assert.equal(result.ok, true);
  assert.equal(result.value.patchDraft.filesChanged.length, 1);
});

test("rejects unsafe, duplicate, oversized, or terminal patch drafts", () => {
  const base = { status: "partial", summary: "Draft.", evidence: [] };
  for (const patchDraft of [
    { patch: "diff", filesChanged: ["workers/preview/src/../auth/permissions.js"] },
    { patch: "diff", filesChanged: ["workers/preview/src/example.js", "workers/preview/src/example.js"] },
    { patch: "x".repeat(12 * 1024 + 1), filesChanged: ["workers/preview/src/example.js"] }
  ]) assert.equal(validateAgentResult({ ...base, patchDraft }).ok, false);
  assert.equal(validateAgentResult({ ...base, status: "completed", patchDraft: { patch: "diff", filesChanged: ["workers/preview/src/example.js"] } }).ok, false);
});
