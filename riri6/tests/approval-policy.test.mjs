import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/approval-policy/src/index.ts", import.meta.url)), "utf8")
  .replace(/^export \{[^\n]+\} from ["']\.\/execution-gate["'];\s*/m, "");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const url = "data:text/javascript;base64," + Buffer.from(compiled).toString("base64");
const policy = await import(url);

test("protected action categories always require owner approval", () => {
  for (const actionKind of ["spend", "publish", "outreach", "finance", "permission_change", "production_deploy"]) {
    assert.equal(policy.evaluateApprovalPolicy({ actionKind, externalSideEffect: false }).requiresApproval, true);
  }
});

test("unknown action kinds fail closed and require owner approval", () => {
  const result = policy.evaluateApprovalPolicy({ actionKind: "unregistered_action", externalSideEffect: false });
  assert.equal(result.requiresApproval, true);
  assert.match(result.reasons.join(" "), /Unknown action kind fails closed/);
});

test("external side effects require approval even for general actions", () => {
  const result = policy.evaluateApprovalPolicy({ actionKind: "general", externalSideEffect: true });
  assert.equal(result.requiresApproval, true);
  assert.match(result.reasons.join(" "), /External side effect/);
});

test("budget overrun requires approval while in-budget internal work does not", () => {
  assert.equal(policy.evaluateApprovalPolicy({
    actionKind: "internal", externalSideEffect: false, amountMinor: 120, budgetLimitMinor: 100
  }).requiresApproval, true);
  assert.equal(policy.evaluateApprovalPolicy({
    actionKind: "internal", externalSideEffect: false, amountMinor: 90, budgetLimitMinor: 100
  }).requiresApproval, false);
});

test("invalid monetary values are rejected", () => {
  assert.throws(() => policy.evaluateApprovalPolicy({
    actionKind: "internal", externalSideEffect: false, amountMinor: -1
  }), /non-negative safe integer/);
});

test("approval decision records require actor and valid timestamp", () => {
  assert.doesNotThrow(() => policy.validateApprovalDecision({
    approvalId: "approval-1", decision: "approved", decidedBy: "owner",
    decidedAt: "2026-12-21T12:00:00.000Z"
  }));
  assert.throws(() => policy.validateApprovalDecision({
    approvalId: "approval-1", decision: "approved", decidedBy: "",
    decidedAt: "invalid"
  }), /required/);
});
