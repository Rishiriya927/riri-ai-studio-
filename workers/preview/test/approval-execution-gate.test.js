import test from "node:test";
import assert from "node:assert/strict";
import { executeApprovedPatch } from "../src/agents/approved-patch-executor.js";
import { createPatchApprovalAction } from "../src/agents/patch-approval-binding.js";
import {
  createApprovalRequest,
  decideApproval,
  consumeApproval,
  executeApprovedAction,
  fingerprintApprovalAction
} from "../src/agents/approval-execution-gate.js";

function fakeDb() {
  const state = { approvals: new Map(), events: [], audits: [], outcomes: [], decisionAudits: [], tasks: new Map(), workflows: new Map() };
  const db = {
    prepare(sql) {
      return {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async run() {
          const [id, actor, action, approvalId, detail, now] = this.values;
          const row = state.approvals.get(approvalId);
          const exists = state.outcomes.some(item => item.approvalId === approvalId);
          const changed = row && row.consumedAt !== null && row.executedBy === actor && !exists;
          if (changed) state.outcomes.push({ id, actor, action, approvalId, detail, now });
          return { meta: { changes: changed ? 1 : 0 } };
        }
      };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) {
        const { sql, values: v } = statement;
        if (sql.startsWith("INSERT INTO approvals")) {
          const [id, taskId, actionKind, reason, requestedAt, actionType, title, details, targetId, fingerprint, expiresAt, budget, currency] = v;
          if (state.approvals.has(id)) throw new Error("duplicate");
          state.approvals.set(id, { id, taskId, actionKind, reason, status: "pending", requestedAt, actionType, title, details, targetId, fingerprint, expiresAt, budget, currency, consumedAt: null, executedBy: null });
          results.push({ meta: { changes: 1 } });
        } else if (sql.startsWith("INSERT INTO approval_events")) {
          state.events.push(v);
          results.push({ meta: { changes: 1 } });
        } else if (sql.startsWith("UPDATE approvals SET status=")) {
          const [decision, now, actor, id] = v;
          const row = state.approvals.get(id);
          const changed = row && row.status === "pending" && row.consumedAt === null && Date.parse(row.expiresAt) > Date.parse(now);
          if (changed) { row.status = decision; row.decidedAt = now; row.decidedBy = actor; }
          results.push({ meta: { changes: changed ? 1 : 0 } });
        } else if (sql.startsWith("INSERT INTO approval_events")) {
          state.events.push(v);
          results.push({ meta: { changes: 1 } });
        } else if (sql.startsWith("UPDATE agent_tasks SET status=")) {
          const [status, now, approvalId, decision, actorId] = v;
          const approval = state.approvals.get(approvalId);
          const task = approval?.taskId ? state.tasks.get(approval.taskId) : null;
          const changed = task && task.status === "awaiting_approval" &&
            approval.status === decision && approval.decidedBy === actorId && approval.decidedAt === now;
          if (changed) { task.status = status; task.updatedAt = now; }
          results.push({ meta: { changes: changed ? 1 : 0 } });
        } else if (sql.startsWith("UPDATE workflow_runs SET status=")) {
          const [status, now, approvalId, decision, actorId] = v;
          const approval = state.approvals.get(approvalId);
          const workflow = approval?.taskId ? state.workflows.get(approval.taskId) : null;
          const changed = workflow && workflow.status === "waiting_approval" &&
            approval.status === decision && approval.decidedBy === actorId && approval.decidedAt === now;
          if (changed) { workflow.status = status; workflow.updatedAt = now; }
          results.push({ meta: { changes: changed ? 1 : 0 } });
        } else if (sql.startsWith("INSERT INTO audit_logs") && sql.includes("decided_by")) {
          const [id, actor, actionName, approvalId, detail, createdAt, decision] = v;
          const approval = state.approvals.get(approvalId);
          const changed = approval && approval.status === decision && approval.decidedBy === actor &&
            approval.decidedAt === createdAt;
          if (changed) state.decisionAudits.push({ id, actor, actionName, approvalId, detail, createdAt });
          results.push({ meta: { changes: changed ? 1 : 0 } });
        } else if (sql.startsWith("UPDATE approvals SET consumed_at=")) {
          const [now, actor, id, actionType, targetId, fingerprint, budget, currency] = v;
          const row = state.approvals.get(id);
          const changed = row && row.status === "approved" && row.consumedAt === null &&
            Date.parse(row.expiresAt) > Date.parse(now) && row.actionType === actionType &&
            row.targetId === targetId && row.fingerprint === fingerprint &&
            row.budget === budget && row.currency === currency;
          if (changed) { row.consumedAt = now; row.executedBy = actor; }
          results.push({ meta: { changes: changed ? 1 : 0 } });
        } else if (sql.startsWith("INSERT INTO audit_logs")) {
          const [id, actor, approvalId, detail, now] = v;
          const row = state.approvals.get(approvalId);
          const changed = row && row.consumedAt === now && row.executedBy === actor &&
            !state.audits.some(item => item.approvalId === approvalId);
          if (changed) state.audits.push({ id, actor, approvalId, detail, now });
          results.push({ meta: { changes: changed ? 1 : 0 } });
        } else {
          throw new Error("unexpected SQL: " + sql);
        }
      }
      return results;
    }
  };
  return { db, state };
}

const now = "2026-12-27T10:00:00.000Z";
const expiresAt = "2026-12-27T11:00:00.000Z";
const action = { operation: "deploy_preview", repository: "RiRi6", ref: "abc123", request: { dryRun: false } };
const actionArgs = {
  actorId: "owner-1", actionType: "deploy", title: "Preview deploy",
  reason: "Owner approved staging release", targetId: "preview-worker",
  action, budgetLimitMinor: 0, budgetCurrency: "INR", expiresAt, now
};

test("fingerprint canonicalizes object key order and binds action type and target", async () => {
  const a = await fingerprintApprovalAction({ actionType: "deploy", targetId: "preview-worker", action: { x: 1, y: 2 } });
  const b = await fingerprintApprovalAction({ actionType: "deploy", targetId: "preview-worker", action: { y: 2, x: 1 } });
  const c = await fingerprintApprovalAction({ actionType: "deploy", targetId: "other-worker", action: { x: 1, y: 2 } });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("approval creation stores exact action fingerprint and requested audit event", async () => {
  const { db, state } = fakeDb();
  const result = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
  assert.equal(result.ok, true);
  assert.equal(result.status, 201);
  assert.equal(result.approvalStatus, "pending");
  const row = state.approvals.get(result.approvalId);
  assert.equal(row.status, "pending");
  assert.equal(row.targetId, "preview-worker");
  assert.equal(row.fingerprint, result.requestFingerprint);
  assert.equal(state.events.length, 1);
});

test("only owner decision moves a pending approval to approved or rejected once", async () => {
  const { db, state } = fakeDb();
  const created = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
  const decision = await decideApproval({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now
  });
  assert.equal(decision.ok, true);
  assert.equal(state.approvals.get(created.approvalId).status, "approved");
  const replay = await decideApproval({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", decision: "rejected", now
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.status, 409);
});

test("approval consumption binds exact action, target, expiry and budget and is single-use under concurrency", async () => {
  const { db, state } = fakeDb();
  const created = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
  await decideApproval({ RIRI6_DB: db }, { approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now });
  const env = { RIRI6_DB: db };
  const consume = () => consumeApproval(env, {
    approvalId: created.approvalId, actorId: "owner-1", actionType: "deploy",
    targetId: "preview-worker", action, budgetLimitMinor: 0, budgetCurrency: "INR", now
  });
  const outcomes = await Promise.all([consume(), consume()]);
  assert.equal(outcomes.filter(item => item.ok).length, 1);
  assert.equal(outcomes.filter(item => item.status === 409).length, 1);
  assert.equal(state.audits.length, 1);
});

test("mismatched target, payload, budget and expired approvals fail closed", async () => {
  for (const mismatch of [
    { targetId: "other-target" },
    { action: { operation: "different" } },
    { budgetLimitMinor: 100 },
    { now: "2026-12-27T12:00:00.000Z" }
  ]) {
    const { db } = fakeDb();
    const created = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
    await decideApproval({ RIRI6_DB: db }, { approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now });
    const result = await consumeApproval({ RIRI6_DB: db }, {
      approvalId: created.approvalId, actorId: "owner-1", actionType: "deploy",
      targetId: "preview-worker", action, budgetLimitMinor: 0, budgetCurrency: "INR", now,
      ...mismatch
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 409);
  }
});


test("rejects actual cost above approved budget before consumption", async () => {
  const { db, state } = fakeDb();
  const created = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
  await decideApproval({ RIRI6_DB: db }, { approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now });
  const result = await consumeApproval({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", actionType: "deploy",
    targetId: "preview-worker", action, budgetLimitMinor: 0, budgetCurrency: "INR",
    actualCostMinor: 1, now
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(state.approvals.get(created.approvalId).consumedAt, null);
});

test("executes only after consuming the exact approval and records one outcome", async () => {
  const { db, state } = fakeDb();
  const created = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
  await decideApproval({ RIRI6_DB: db }, { approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now });
  let dispatched = false;
  const result = await executeApprovedAction({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", actionType: "deploy",
    targetId: "preview-worker", action, budgetLimitMinor: 0, budgetCurrency: "INR",
    actualCostMinor: 0, now
  }, async context => {
    dispatched = true;
    assert.equal(state.approvals.get(created.approvalId).consumedAt, now);
    assert.equal(context.approvalId, created.approvalId);
    return { ok: true, receipt: "dry-run-receipt" };
  });
  assert.equal(dispatched, true);
  assert.equal(result.ok, true);
  assert.equal(result.outcome, "succeeded");
  assert.equal(state.outcomes.length, 1);
});

test("records failed execution outcomes without exposing executor exception text", async () => {
  const { db, state } = fakeDb();
  const created = await createApprovalRequest({ RIRI6_DB: db }, actionArgs);
  await decideApproval({ RIRI6_DB: db }, { approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now });
  const result = await executeApprovedAction({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", actionType: "deploy",
    targetId: "preview-worker", action, budgetLimitMinor: 0, budgetCurrency: "INR",
    now
  }, async () => { throw new Error("secret provider data"); });
  assert.equal(result.ok, false);
  assert.equal(result.outcome, "failed");
  assert.equal(state.outcomes.length, 1);
  assert.equal(state.outcomes[0].detail.includes("secret provider data"), false);
});

test("refuses an executor when approval consumption fails", async () => {
  const { db } = fakeDb();
  let dispatched = false;
  const result = await executeApprovedAction({ RIRI6_DB: db }, {
    approvalId: "missing-approval", actorId: "owner-1", actionType: "deploy",
    targetId: "preview-worker", action, budgetLimitMinor: 0, budgetCurrency: "INR", now
  }, async () => { dispatched = true; return { ok: true }; });
  assert.equal(result.ok, false);
  assert.equal(dispatched, false);
});


test("approval decision atomically advances the linked task and workflow", async () => {
  const { db, state } = fakeDb();
  const taskId = "task-linked-1";
  state.tasks.set(taskId, { status: "awaiting_approval" });
  state.workflows.set(taskId, { status: "waiting_approval" });
  const created = await createApprovalRequest({ RIRI6_DB: db }, { ...actionArgs, taskId });
  const decision = await decideApproval({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now
  });
  assert.equal(decision.ok, true);
  assert.equal(state.tasks.get(taskId).status, "queued");
  assert.equal(state.workflows.get(taskId).status, "queued");
  assert.equal(state.decisionAudits.length, 1);
  assert.equal(state.decisionAudits[0].actionName, "approval_decision_approved");
});

test("rejection atomically cancels the linked task and workflow", async () => {
  const { db, state } = fakeDb();
  const taskId = "task-linked-2";
  state.tasks.set(taskId, { status: "awaiting_approval" });
  state.workflows.set(taskId, { status: "waiting_approval" });
  const created = await createApprovalRequest({ RIRI6_DB: db }, { ...actionArgs, taskId });
  const decision = await decideApproval({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", decision: "rejected", now
  });
  assert.equal(decision.ok, true);
  assert.equal(state.tasks.get(taskId).status, "cancelled");
  assert.equal(state.workflows.get(taskId).status, "cancelled");
  assert.equal(state.decisionAudits[0].actionName, "approval_decision_rejected");
});


const patchFixture = {
  objective: "Apply an approved, narrowly scoped null guard",
  repository: "Rishiriya927/riri-ai-studio-",
  branch: "riri-6.0-development",
  expectedHeadSha: "a".repeat(40),
  patch: [
    "diff --git a/workers/preview/src/utils/example.js b/workers/preview/src/utils/example.js",
    "index 1111111..2222222 100644",
    "--- a/workers/preview/src/utils/example.js",
    "+++ b/workers/preview/src/utils/example.js",
    "@@ -1 +1 @@",
    "-export const value = input.trim();",
    "+export const value = input == null ? \"\" : input.trim();"
  ].join("\\n"),
  filesChanged: ["workers/preview/src/utils/example.js"]
};

async function approvedPatchFixture() {
  const { db, state } = fakeDb();
  const prepared = await createPatchApprovalAction(patchFixture);
  assert.equal(prepared.ok, true);
  const created = await createApprovalRequest({ RIRI6_DB: db }, {
    actorId: "owner-1", actionType: prepared.actionType,
    title: "Approve exact Developer Agent patch",
    reason: patchFixture.objective, targetId: prepared.targetId,
    action: prepared.action, expiresAt, now
  });
  assert.equal(created.ok, true);
  const decision = await decideApproval({ RIRI6_DB: db }, {
    approvalId: created.approvalId, actorId: "owner-1", decision: "approved", now
  });
  assert.equal(decision.ok, true);
  return { db, state, prepared, approvalId: created.approvalId };
}

test("end-to-end: exact owner-approved patch is verified, consumed once, dispatched and audited", async () => {
  const { db, state, prepared, approvalId } = await approvedPatchFixture();
  const headCalls = [];
  const writes = [];
  const args = {
    approvalId, actorId: "owner-1", actionType: prepared.actionType,
    targetId: prepared.targetId, action: prepared.action,
    requestFingerprint: prepared.requestFingerprint,
    now,
    getCurrentHead: async scope => {
      headCalls.push(scope);
      return patchFixture.expectedHeadSha;
    },
    applyPatch: async payload => {
      writes.push(payload);
      assert.equal(state.approvals.get(approvalId).consumedAt, now);
      return { ok: true, commitSha: "c".repeat(40) };
    }
  };
  const result = await executeApprovedPatch({ RIRI6_DB: db }, args);
  assert.equal(result.ok, true);
  assert.equal(result.outcome, "succeeded");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].patch, patchFixture.patch);
  assert.deepEqual(writes[0].filesChanged, patchFixture.filesChanged);
  assert.equal(headCalls.length, 2);
  assert.equal(state.audits.length, 1);
  assert.equal(state.outcomes.length, 1);

  const replay = await executeApprovedPatch({ RIRI6_DB: db }, args);
  assert.equal(replay.ok, false);
  assert.equal(replay.status, 409);
  assert.equal(writes.length, 1);
});

test("end-to-end: stale HEAD or tampered patch is rejected before approval consumption or dispatch", async () => {
  for (const change of ["stale-head", "tampered-patch"]) {
    const { db, state, prepared, approvalId } = await approvedPatchFixture();
    let writes = 0;
    const action = structuredClone(prepared.action);
    if (change === "tampered-patch") action.input.patch += "\\n# attacker";
    const result = await executeApprovedPatch({ RIRI6_DB: db }, {
      approvalId, actorId: "owner-1", actionType: prepared.actionType,
      targetId: prepared.targetId, action,
      requestFingerprint: prepared.requestFingerprint, now,
      getCurrentHead: async () => change === "stale-head" ? "b".repeat(40) : patchFixture.expectedHeadSha,
      applyPatch: async () => { writes++; return { ok: true }; }
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 409);
    assert.equal(writes, 0);
    assert.equal(state.approvals.get(approvalId).consumedAt, null);
  }
});

test("end-to-end: HEAD changing between verification and dispatch prevents the write", async () => {
  const { db, state, prepared, approvalId } = await approvedPatchFixture();
  let headReads = 0;
  let writes = 0;
  const result = await executeApprovedPatch({ RIRI6_DB: db }, {
    approvalId, actorId: "owner-1", actionType: prepared.actionType,
    targetId: prepared.targetId, action: prepared.action,
    requestFingerprint: prepared.requestFingerprint, now,
    getCurrentHead: async () => (++headReads === 1 ? patchFixture.expectedHeadSha : "d".repeat(40)),
    applyPatch: async () => { writes++; return { ok: true }; }
  });
  assert.equal(result.ok, false);
  assert.equal(result.outcome, "failed");
  assert.equal(writes, 0);
  assert.equal(state.approvals.get(approvalId).consumedAt, now);
  assert.equal(state.outcomes.length, 1);
});
