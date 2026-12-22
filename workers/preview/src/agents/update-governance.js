// Update governance for RiRi 6.0 agents.
// Update discovery may be automatic; activation is gated by integrity, tests, and risk class.
const VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const RISK_LEVELS = new Set(["patch", "minor", "major", "security", "model"]);

export function validateAgentUpdateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { ok: false, errors: ["manifest_must_be_object"] };
  }
  if (typeof manifest.agentId !== "string" || !/^[a-z][a-z0-9_-]{1,63}$/.test(manifest.agentId)) errors.push("invalid_agent_id");
  if (typeof manifest.version !== "string" || !VERSION.test(manifest.version)) errors.push("invalid_version");
  if (typeof manifest.artifactSha256 !== "string" || !SHA256.test(manifest.artifactSha256)) errors.push("invalid_artifact_digest");
  if (typeof manifest.source !== "string" || !/^https:\/\//i.test(manifest.source)) errors.push("https_source_required");
  if (!RISK_LEVELS.has(manifest.risk)) errors.push("invalid_update_risk");
  if (typeof manifest.releaseNotes !== "string" || !manifest.releaseNotes.trim() || manifest.releaseNotes.length > 4000) errors.push("invalid_release_notes");
  if (typeof manifest.publishedAt !== "string" || !Number.isFinite(Date.parse(manifest.publishedAt))) errors.push("invalid_published_at");
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { ...manifest, agentId: manifest.agentId, version: manifest.version, artifactSha256: manifest.artifactSha256.toLowerCase() } };
}

export function classifyAgentUpdate(currentVersion, nextVersion, risk) {
  if (!VERSION.test(currentVersion ?? "") || !VERSION.test(nextVersion ?? "") || !RISK_LEVELS.has(risk)) {
    return { ok: false, error: "invalid_version_or_risk" };
  }
  const current = currentVersion.split(".").map(Number);
  const next = nextVersion.split(".").map(Number);
  const comparison = next.findIndex((part, index) => part !== current[index]);
  if (comparison === -1) return { ok: true, available: false, activation: "none", reason: "same_version" };
  if (next[comparison] < current[comparison]) return { ok: true, available: false, activation: "blocked", reason: "downgrade_requires_recovery_review" };
  const breaking = comparison === 0 || risk === "major" || risk === "security" || risk === "model";
  return {
    ok: true,
    available: true,
    activation: "stage_and_test",
    ownerApprovalRequired: breaking,
    autoActivate: false,
    reason: breaking ? "sensitive_update_requires_owner_approval" : "stage_and_test_before_activation"
  };
}

export function evaluateAgentUpdate(manifest, currentVersion, checks = {}) {
  const validated = validateAgentUpdateManifest(manifest);
  if (!validated.ok) return { ok: false, state: "rejected", errors: validated.errors };
  const classification = classifyAgentUpdate(currentVersion, validated.value.version, validated.value.risk);
  if (!classification.ok) return { ok: false, state: "rejected", errors: [classification.error] };
  if (!classification.available) return { ok: true, state: classification.activation === "blocked" ? "blocked" : "current", reason: classification.reason };
  const requiredChecks = ["signatureVerified", "digestVerified", "testsPassed", "securityReviewPassed", "compatibilityPassed"];
  const failed = requiredChecks.filter(key => checks[key] !== true);
  if (failed.length) return { ok: true, state: "quarantined", failedChecks: failed, autoActivate: false };
  return {
    ok: true,
    state: "ready_for_owner_review",
    agentId: validated.value.agentId,
    version: validated.value.version,
    ownerApprovalRequired: classification.ownerApprovalRequired,
    autoActivate: false,
    rollbackRequired: true
  };
}
