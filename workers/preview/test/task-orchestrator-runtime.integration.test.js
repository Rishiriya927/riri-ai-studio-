import test from "node:test";
import assert from "node:assert/strict";
import { executeClaimedAgentTask } from "../src/agents/task-execution-service.js";
import { runOrchestratorPlan } from "../src/agents/orchestrator-runtime.js";

function envWithResultStore() {
  const calls = [];
  return {
    calls,
    RIRI6_DB: {
      prepare(sql) {
        return { bind(...args) { return { sql, args }; } };
      },
      async batch(statements) {
        calls.push(statements);
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
}

test("claimed task project scope reaches orchestrator runtime and registered adapter", async () => {
  const env = envWithResultStore();
  const adapterContexts = [];
  const result = await executeClaimedAgentTask({
    env,
    task: {
      taskId: "task-123",
      workflowId: "workflow-123",
      projectId: "banking-app",
      agentId: "developer",
      operationId: "inspect_repository",
      actionType: "read_repository",
      requiresApproval: false,
      objective: "Inspect the isolated Banking App workspace.",
      status: "running",
      claimToken: "claim-token-fixture",
      leaseExpiresAt: "2027-01-01T00:02:00.000Z",
      input: { objective: "Inspect README and project structure.", files: ["README.md"] }
    },
    actorId: "owner-1",
    executeAgent: async claimed => {
      const dispatched = await runOrchestratorPlan({
        plan: {
          summary: "Inspect one project-scoped task",
          tasks: [{
            taskId: "inspect",
            agentId: claimed.agentId,
            operationId: claimed.operationId,
            objective: claimed.objective
          }]
        },
        adapters: {
          developer: async context => {
            adapterContexts.push(context);
            return {
              status: "completed",
              summary: "Repository inspection completed.",
              evidence: [{ kind: "test", reference: "adapter:inspection" }]
            };
          }
        },
        context: {
          ownerId: "owner-1",
          projectId: claimed.projectId,
          traceId: "trace-banking-1",
          inputByTaskId: { inspect: claimed.input }
        }
      });
      assert.equal(dispatched.ok, true);
      return dispatched.results[0].result;
    },
    now: () => new Date("2026-12-25T00:00:00.000Z")
  });

  assert.equal(result.ok, true);
  assert.equal(adapterContexts.length, 1);
  assert.equal(adapterContexts[0].context.projectId, "banking-app");
  assert.equal(adapterContexts[0].context.ownerId, "owner-1");
  assert.deepEqual(adapterContexts[0].input.files, ["README.md"]);
  assert.equal(env.calls.length, 1);
});
