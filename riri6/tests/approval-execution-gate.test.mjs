import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/approval-policy/src/execution-gate.ts", import.meta.url)), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const policy = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

function fakeDb({ row = { id: "approval-1" }, auditFails = false } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return { bind(...values) { return {
        async first() { calls.push({ sql, values }); return row; },
        async run() { calls.push({ sql, values }); if (auditFails) throw new Error("audit unavailable"); return { success: true }; }
      }; } };
    }
  };
}
const request = {
  approvalId: "approval-1", actionKind: "publish", targetId: "channel-1",
  requestFingerprint: "sha256:abc123", now: "2026-12-24T10:00:00.000Z",
  executorId: "owner-1"
};

test("consumes an approved action with exact action, target and fingerprint and records authorization", async () => {
  const db = fakeDb();
  const result = await policy.consumeApprovalForExecution(db, request);
  assert.deepEqual(result, { consumed: true, reason: "consumed" });
  assert.match(db.calls[0].sql, /status = 'approved'/);
  assert.match(db.calls[0].sql, /action_kind = \?4/);
  assert.match(db.calls[0].sql, /target_id = \?5/);
  assert.match(db.calls[0].sql, /request_fingerprint = \?6/);
  assert.match(db.calls[0].sql, /expires_at > \?7/);
  assert.match(db.calls[0].sql, /consumed_at IS NULL/);
  assert.equal(db.calls[0].values[3], "publish");
  assert.equal(db.calls[0].values[4], "channel-1");
  assert.equal(db.calls[0].values[5], "sha256:abc123");
  assert.equal(db.calls.length, 2);
});

test("binds budget and currency to the approval ceiling", async () => {
  const db = fakeDb();
  await policy.consumeApprovalForExecution(db, { ...request, amountMinor: 1250, currency: "INR" });
  assert.match(db.calls[0].sql, /budget_limit_minor/);
  assert.match(db.calls[0].sql, /budget_currency = \?9/);
  assert.equal(db.calls[0].values[7], 1250);
  assert.equal(db.calls[0].values[8], "INR");
});

test("fails closed when no matching approved row is returned", async () => {
  const db = fakeDb({ row: null });
  const result = await policy.consumeApprovalForExecution(db, request);
  assert.equal(result.consumed, false);
  assert.equal(db.calls.length, 1);
});

test("rejects malformed requests before database access", async () => {
  const db = fakeDb();
  const result = await policy.consumeApprovalForExecution(db, { ...request, amountMinor: -1, currency: "INR" });
  assert.equal(result.reason, "invalid_request");
  assert.equal(db.calls.length, 0);
});

test("does not authorize execution if the authorization audit write fails", async () => {
  const db = fakeDb({ auditFails: true });
  await assert.rejects(() => policy.consumeApprovalForExecution(db, request), /audit unavailable/);
  assert.equal(db.calls.length, 2);
});

test("records success or failure outcomes under the verified executor identity", async () => {
  const db = fakeDb();
  await policy.recordApprovalExecutionOutcome(db, {
    approvalId: "approval-1", executorId: "owner-1", outcome: "succeeded", detail: "provider accepted"
  });
  assert.equal(db.calls[0].values[2], "approval.execution_succeeded");
  assert.equal(db.calls[0].values[1], "owner-1");
  assert.equal(db.calls[0].values[3], "approval-1");
});


test("execution helper never invokes a protected executor when approval cannot be consumed", async () => {
  const db = fakeDb({ row: null });
  let executed = false;
  const result = await policy.executeApprovedAction(db, request, async () => {
    executed = true;
    return "should-not-run";
  });
  assert.equal(result.authorized, false);
  assert.equal(executed, false);
  assert.equal(db.calls.length, 1);
});

test("execution helper consumes before execution and records the success outcome", async () => {
  const db = fakeDb();
  const order = [];
  const result = await policy.executeApprovedAction(db, request, async () => {
    order.push("protected-executor");
    return "provider-result";
  });
  assert.deepEqual(result, { authorized: true, value: "provider-result" });
  assert.deepEqual(order, ["protected-executor"]);
  assert.equal(db.calls.length, 3);
  assert.match(db.calls[1].sql, /approval\.execution_authorized/);
  assert.equal(db.calls[1].values[2], request.approvalId);
  assert.equal(db.calls[2].values[2], "approval.execution_succeeded");
});

test("execution helper records a failed outcome and rethrows executor errors", async () => {
  const db = fakeDb();
  await assert.rejects(
    () => policy.executeApprovedAction(db, request, async () => {
      throw new Error("provider failed");
    }),
    /provider failed/
  );
  assert.equal(db.calls.length, 3);
  assert.equal(db.calls[2].values[2], "approval.execution_failed");
  assert.equal(db.calls[2].values[1], request.executorId);
  assert.equal(db.calls[2].values[3], request.approvalId);
});
