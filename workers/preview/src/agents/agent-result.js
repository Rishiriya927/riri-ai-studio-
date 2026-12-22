const MAX_SUMMARY = 1200;
const MAX_ITEMS = 20;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;

export function validateAgentResult(value) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["result_must_be_object"] };
  }
  const allowed = new Set(["status", "summary", "evidence", "testRunIds", "blockedReason"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) errors.push("unknown_result_field:" + key);
  }
  if (!["completed", "partial", "blocked", "failed"].includes(value.status)) {
    errors.push("invalid_result_status");
  }
  if (typeof value.summary !== "string" || !value.summary.trim() || value.summary.length > MAX_SUMMARY) {
    errors.push("invalid_result_summary");
  }
  if (!Array.isArray(value.evidence) || value.evidence.length > MAX_ITEMS) {
    errors.push("invalid_evidence_list");
  } else {
    value.evidence.forEach((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        errors.push("invalid_evidence_item:" + index);
        return;
      }
      const keys = Object.keys(item);
      if (keys.some(key => !["kind", "reference", "note"].includes(key))) {
        errors.push("unknown_evidence_field:" + index);
      }
      if (typeof item.kind !== "string" || !["source", "test", "artifact", "log"].includes(item.kind)) {
        errors.push("invalid_evidence_kind:" + index);
      }
      if (typeof item.reference !== "string" || !ID.test(item.reference)) {
        errors.push("invalid_evidence_reference:" + index);
      }
      if (item.note !== undefined && (typeof item.note !== "string" || item.note.length > 500)) {
        errors.push("invalid_evidence_note:" + index);
      }
    });
  }
  if (value.testRunIds !== undefined) {
    if (!Array.isArray(value.testRunIds) || value.testRunIds.length > MAX_ITEMS ||
        !value.testRunIds.every(id => typeof id === "string" && ID.test(id))) {
      errors.push("invalid_test_run_ids");
    }
  }
  if (value.blockedReason !== undefined &&
      (typeof value.blockedReason !== "string" || value.blockedReason.length > 500)) {
    errors.push("invalid_blocked_reason");
  }
  if (value.status === "completed" && (!Array.isArray(value.evidence) || value.evidence.length === 0)) {
    errors.push("completed_requires_evidence");
  }
  if (value.status === "failed" && (typeof value.blockedReason !== "string" || !value.blockedReason.trim())) {
    errors.push("failed_requires_reason");
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    value: {
      status: value.status,
      summary: value.summary.trim(),
      evidence: value.evidence.map(item => ({
        kind: item.kind,
        reference: item.reference,
        ...(item.note === undefined ? {} : { note: item.note })
      })),
      testRunIds: value.testRunIds ?? [],
      ...(value.blockedReason === undefined ? {} : { blockedReason: value.blockedReason.trim() })
    }
  };
}
