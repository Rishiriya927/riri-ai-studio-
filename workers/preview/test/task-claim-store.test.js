import test from "node:test";
import assert from "node:assert/strict";
import { claimNextQueuedTask } from "../src/agents/task-claim-store.js";

function fakeDb({ claimed = null, workflow = null, fail = false } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              calls.push({ method: "first", sql, args });
              if (fail) throw new Error("database details");
              if (sql.startsWith("UPDATE agent_tasks")) return claimed ? { ...claimed, claim_token: args[0] } : null;
              return workflow;
            },
            async run() {
              calls.push({ method: "run", sql, args });
              if (fail) throw new Error("database details");
              return { success: true };
            }
          };
        }
      };
    }
  };
}

const claimed = {
  id: "11111111-1111-4111-8111-111111111111",
  project_id: "project-a",
  agent_id: "developer",
  objective: "Inspect the patch.",
  status: "running",
  attempt_count: 1,
  claim_token: "opaque-claim-token",
  lease_expires_at: "2026-12-23T00:02:00.000Z"
};

test("atomically claims one queued task and loads its workflow input", async () => {
  const db = fakeDb({
    claimed,
    workflow: { id: "22222222-2222-4222-8222-222222222222", input_json: JSON.stringify({ __ririTaskPolicy: { operationId: "inspect_repository", actionType: "read_repository", requiresApproval: false }, input: { objective: "Inspect" } }) }
  });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, {
    actorId: "owner-1", projectId: "project-a", nowMs: Date.parse("2026-12-23T00:00:00.000Z")
  });
  assert.equal(result.ok, true);
  assert.equal(result.task.taskId, claimed.id);
  assert.equal(result.task.projectId, "project-a");
  assert.match(db.calls[0].sql, /project_id=\?4/);
  assert.ok(db.calls[0].args.includes("project-a"));
  assert.equal(result.task.input.objective, "Inspect");
  assert.equal(result.task.operationId, "inspect_repository");
  assert.equal(result.task.actionType, "read_repository");
  assert.match(db.calls[0].sql, /^UPDATE agent_tasks/);
  assert.match(db.calls[0].sql, /RETURNING/);
  assert.equal(db.calls.length, 4);
});

test("fails closed when a claimed task has no project scope", async () => {
  const db = fakeDb({ claimed: { ...claimed, project_id: null } });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "owner-1", projectId: "project-a" });
  assert.equal(result.error, "invalid_task_claim_result");
});

test("returns an empty queue without follow-up writes", async () => {
  const db = fakeDb({ claimed: null });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "owner-1", projectId: "project-a" });
  assert.deepEqual(result, { ok: true, task: null });
  assert.equal(db.calls.length, 1);
});

test("fails closed when the lease migration or D1 is unavailable", async () => {
  const db = fakeDb({ fail: true });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "owner-1", projectId: "project-a" });
  assert.equal(result.error, "task_claim_unavailable");
});

test("rejects invalid actor and lease settings", async () => {
  const db = fakeDb();
  const noActor = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "" });
  assert.equal(noActor.error, "invalid_task_actor");
  const badLease = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "owner-1", projectId: "project-a", leaseDurationMs: 2 });
  assert.equal(badLease.error, "invalid_task_lease");
});

test("requires a project scope before attempting a queue claim", async () => {
  const db = fakeDb();
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "owner-1" });
  assert.equal(result.error, "invalid_task_project");
  assert.equal(db.calls.length, 0);
});

test("rejects a claim returned for a different project", async () => {
  const db = fakeDb({
    claimed: { ...claimed, project_id: "banking-app" },
    workflow: { id: "22222222-2222-4222-8222-222222222222", input_json: JSON.stringify({ __ririTaskPolicy: { operationId: "inspect_repository", actionType: "read_repository", requiresApproval: false }, input: {} }) }
  });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, { actorId: "owner-1", projectId: "project-a" });
  assert.equal(result.error, "invalid_task_claim_result");
});

test("restricts claims to the explicit read-only agent allowlist", async () => {
  const db = fakeDb({ claimed: { ...claimed, agent_id: "github-ops" },
    workflow: { id: "22222222-2222-4222-8222-222222222222", input_json: JSON.stringify({
      __ririTaskPolicy: { operationId: "read_branch", actionType: "read_repository", requiresApproval: false }, input: {}
    }) }
  });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, {
    actorId: "owner-1", projectId: "project-a",
    allowedAgentIds: ["github-ops", "cloudflare-ops"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.task.agentId, "github-ops");
  assert.match(db.calls[0].sql, /agent_id IN \(\?7,\?8\)/);
  assert.deepEqual(db.calls[0].args.slice(6), ["github-ops", "cloudflare-ops"]);
});

test("allows the trusted read-only developer agent in the explicit queue allowlist", async () => {
  const db = fakeDb({ claimed: { ...claimed, agent_id: "developer" },
    workflow: { id: "22222222-2222-4222-8222-222222222222", input_json: JSON.stringify({
      __ririTaskPolicy: { operationId: "inspect_repository", actionType: "read_repository", requiresApproval: false }, input: {}
    }) }
  });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, {
    actorId: "owner-1", projectId: "project-a",
    allowedAgentIds: ["developer", "github-ops", "cloudflare-ops"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.task.agentId, "developer");
  assert.ok(db.calls[0].sql.includes("agent_id IN (?7,?8,?9)"));
});

test("rejects an allowlist containing any non-approved agent before database access", async () => {
  const db = fakeDb();
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, {
    actorId: "owner-1", projectId: "project-a", allowedAgentIds: ["backend"]
  });
  assert.equal(result.error, "invalid_agent_allowlist");
  assert.equal(db.calls.length, 0);
});

test("atomic claim query excludes approval-required or malformed workflow policy envelopes", async () => {
  const db = fakeDb({ claimed: null });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, {
    actorId: "owner-1", projectId: "project-a",
    allowedAgentIds: ["developer", "github-ops", "cloudflare-ops"]
  });
  assert.deepEqual(result, { ok: true, task: null });
  const claimSql = db.calls[0].sql;
  assert.match(claimSql, /json_valid\(w\.input_json\)/);
  assert.match(claimSql, /json_extract\(w\.input_json, '\$\.__ririTaskPolicy\.requiresApproval'\)=0/);
  assert.match(claimSql, /agent_tasks\.agent_id='developer'.*inspect_repository.*read_repository/);
  assert.doesNotMatch(claimSql, /draft_patch|draft_api_change|draft_migration/);
  assert.match(claimSql, /a\.actor_id=\?6 AND a\.action='agent_task_queued'/);
  assert.equal((claimSql.match(/a\.actor_id=\?6/g) ?? []).length, 2);
  assert.equal(db.calls[0].args[5], "owner-1");
});


test("admits the Boss Agent only for its trusted internal plan_work queue operation", async () => {
  const db = fakeDb({
    claimed: { ...claimed, agent_id: "orchestrator" },
    workflow: { id: "33333333-3333-4333-8333-333333333333", input_json: JSON.stringify({
      __ririTaskPolicy: { operationId: "plan_work", actionType: "internal", requiresApproval: false },
      input: {
        goal: "Inspect RiRi 6.0",
        plan: { summary: "Read-only check", tasks: [
          { taskId: "branch", agentId: "github-ops", operationId: "read_branch", objective: "Read branch" }
        ] }
      }
    }) }
  });
  const result = await claimNextQueuedTask({ RIRI6_DB: db }, {
    actorId: "owner-1", projectId: "project-a",
    allowedAgentIds: ["orchestrator", "developer", "github-ops", "cloudflare-ops"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.task.agentId, "orchestrator");
  assert.equal(result.task.operationId, "plan_work");
  assert.equal(result.task.actionType, "internal");
  assert.equal(result.task.requiresApproval, false);
  assert.match(db.calls[0].sql, /agent_tasks\.agent_id='orchestrator'.*plan_work.*internal/);
  assert.deepEqual(db.calls[0].args.slice(6), ["orchestrator", "developer", "github-ops", "cloudflare-ops"]);
});
