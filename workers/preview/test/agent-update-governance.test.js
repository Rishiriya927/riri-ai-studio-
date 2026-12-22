import test from "node:test";
import assert from "node:assert/strict";
import { validateAgentUpdateManifest, classifyAgentUpdate, evaluateAgentUpdate } from "../src/agents/update-governance.js";

const manifest = {
  agentId: "qa",
  version: "0.2.0",
  artifactSha256: "a".repeat(64),
  source: "https://updates.example.invalid/riri/qa/0.2.0",
  risk: "minor",
  releaseNotes: "Improves QA analysis output validation.",
  publishedAt: "2026-12-22T12:00:00.000Z"
};

test("accepts a complete HTTPS update manifest with a SHA-256 digest", () => {
  const result = validateAgentUpdateManifest(manifest);
  assert.equal(result.ok, true);
  assert.equal(result.value.artifactSha256, "a".repeat(64));
});

test("rejects malformed manifest and non-HTTPS artifact source", () => {
  const result = validateAgentUpdateManifest({ ...manifest, source: "http://example.invalid/file", artifactSha256: "bad" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("https_source_required"));
  assert.ok(result.errors.includes("invalid_artifact_digest"));
});

test("classifies patch and minor updates for staged testing, never direct activation", () => {
  for (const [version, risk] of [["0.1.1", "patch"], ["0.2.0", "minor"]]) {
    const result = classifyAgentUpdate("0.1.0", version, risk);
    assert.equal(result.activation, "stage_and_test");
    assert.equal(result.autoActivate, false);
    assert.equal(result.ownerApprovalRequired, false);
  }
});

test("requires owner approval for major, security, model and major-version updates", () => {
  for (const [version, risk] of [["0.1.1", "security"], ["0.1.1", "model"], ["0.2.0", "major"], ["1.0.0", "minor"]]) {
    const result = classifyAgentUpdate("0.1.0", version, risk);
    assert.equal(result.ownerApprovalRequired, true);
    assert.equal(result.autoActivate, false);
  }
});

test("blocks downgrade and recognizes current version", () => {
  assert.equal(classifyAgentUpdate("0.2.0", "0.1.9", "patch").reason, "downgrade_requires_recovery_review");
  assert.equal(classifyAgentUpdate("0.2.0", "0.2.0", "patch").available, false);
});

test("quarantines updates until every integrity, test and security gate passes", () => {
  const result = evaluateAgentUpdate(manifest, "0.1.0", { signatureVerified: true, digestVerified: true, testsPassed: true });
  assert.equal(result.state, "quarantined");
  assert.ok(result.failedChecks.includes("securityReviewPassed"));
  assert.equal(result.autoActivate, false);
});

test("marks a fully checked update ready for owner review with rollback required", () => {
  const result = evaluateAgentUpdate(manifest, "0.1.0", {
    signatureVerified: true, digestVerified: true, testsPassed: true,
    securityReviewPassed: true, compatibilityPassed: true
  });
  assert.equal(result.state, "ready_for_owner_review");
  assert.equal(result.rollbackRequired, true);
  assert.equal(result.autoActivate, false);
});
