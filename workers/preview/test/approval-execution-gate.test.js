import test from "node:test";
import assert from "node:assert/strict";
import {
  createApprovalRequest,
  decideApproval,
  consumeApproval,
  fingerprintApprovalAction
} from "../src/agents/approval-execution-gate.js";

function fakeDb() {
  const state = { approvals: new Map(), events: [], audits: [] };
  const db = {
    prepare(sql) {
      return {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; }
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
