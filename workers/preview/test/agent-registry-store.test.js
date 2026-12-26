import test from "node:test";
import assert from "node:assert/strict";
import { AGENTS } from "../src/agents/registry.js";
import { buildAgentRegistryStatements, syncAgentRegistry } from "../src/agents/registry-store.js";

function fakeDb() {
  const prepared = [];
  let batches = 0;
  return {
    prepared,
    get batches() { return batches; },
    prepare(sql) {
      const statement = {
        sql,
        values: null,
        bind(...values) { statement.values = values; return statement; }
      };
      prepared.push(statement);
      return statement;
    },
    async batch(statements) {
      batches += 1;
      assert.equal(statements.length, AGENTS.length);
      return statements.map(() => ({ success: true }));
    }
  };
}

test("builds one idempotent disabled-by-default upsert per approved agent spec", () => {
  const db = fakeDb();
  const statements = buildAgentRegistryStatements(db);
  assert.equal(statements.length, AGENTS.length);
  for (const statement of statements) {
    assert.match(statement.sql, /ON CONFLICT\\(id\\) DO UPDATE/);
    assert.match(statement.sql, /VALUES \\(\\?1, \\?2, \\?3, \\?4, \\?5, \\?6, \\?7, \\?8\\)/);
    assert.match(statement.sql, /enabled=CASE WHEN excluded\\.enabled=1 THEN 1 ELSE agent_registry\\.enabled END/);
    assert.equal(statement.values.length, 8);
    assert.equal(statement.values[7], 0);
  }
  assert.deepEqual(statements.map(item => item.values[0]), AGENTS.map(agent => agent.id));
});

test("explicit runtime activation enables only the bounded read-only agent allowlist", () => {
  const db = fakeDb();
  const statements = buildAgentRegistryStatements(db, AGENTS, { enableReadOnlyRuntimeAgents: true });
  const enabledIds = statements.filter(statement => statement.values[7] === 1).map(statement => statement.values[0]);
  assert.deepEqual(enabledIds, ["orchestrator", "developer", "github-ops", "cloudflare-ops"]);
  for (const statement of statements.filter(item => item.values[7] === 0)) {
    assert.ok(["backend", "database", "qa", "security", "research"].includes(statement.values[0]));
  }
});

test("rejects non-boolean activation flags before preparing statements", () => {
  const db = fakeDb();
  assert.throws(
    () => buildAgentRegistryStatements(db, AGENTS, { enableReadOnlyRuntimeAgents: "true" }),
    /invalid_registry_activation_option/
  );
  assert.equal(db.prepared.length, 0);
});

test("serializes capabilities and schemas as JSON", () => {
  const db = fakeDb();
  const [statement] = buildAgentRegistryStatements(db, [AGENTS.find(agent => agent.id === "qa")]);
  assert.deepEqual(JSON.parse(statement.values[3]), AGENTS.find(agent => agent.id === "qa").capabilities);
  const inputSchema = JSON.parse(statement.values[4]);
  const outputSchema = JSON.parse(statement.values[5]);
  assert.equal(inputSchema.type, "object");
  assert.equal(inputSchema.additionalProperties, false);
  assert.equal(outputSchema.type, "object");
  assert.equal(outputSchema.properties.execution.const, "analysis_only");
  assert.equal(outputSchema.properties.testsExecuted.const, false);
});

test("sync uses a single D1 batch and reports the number of specs", async () => {
  const db = fakeDb();
  const result = await syncAgentRegistry(db);
  assert.deepEqual(result, { synced: AGENTS.length });
  assert.equal(db.batches, 1);
});

test("sync forwards an explicit read-only activation choice", async () => {
  const db = fakeDb();
  await syncAgentRegistry(db, AGENTS, { enableReadOnlyRuntimeAgents: true });
  const enabled = db.prepared.filter(statement => statement.values[7] === 1).map(statement => statement.values[0]);
  assert.deepEqual(enabled, ["orchestrator", "developer", "github-ops", "cloudflare-ops"]);
});

test("empty sync performs no database batch", async () => {
  const db = fakeDb();
  assert.deepEqual(await syncAgentRegistry(db, []), { synced: 0 });
  assert.equal(db.batches, 0);
});

test("rejects invalid registry input before preparing statements", () => {
  const db = fakeDb();
  assert.throws(() => buildAgentRegistryStatements(db, [{ id: " " }]), /invalid_agent_id/);
  assert.throws(() => buildAgentRegistryStatements(db, {}), /agents_array_required/);
  assert.equal(db.prepared.length, 0);
});

test("every registered agent has explicit bounded input and output contracts", () => {
  for (const agent of AGENTS) {
    assert.equal(agent.inputSchema?.type, "object", agent.id + " input schema");
    assert.equal(agent.outputSchema?.type, "object", agent.id + " output schema");
    assert.ok(agent.outputSchema.properties && Object.keys(agent.outputSchema.properties).length > 0);
  }
});
