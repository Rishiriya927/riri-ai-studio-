import test from "node:test";
import assert from "node:assert/strict";
import { assertAgentRegistrySchema, inspectAgentRegistrySchema } from "../src/agents/registry-schema-check.js";

const required = [
  "id", "name", "description", "capabilities_json", "input_schema_json",
  "output_schema_json", "permission_scope", "enabled", "created_at", "updated_at"
];

function fakeDb(columns) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      calls.push(sql);
      return { async all() { return { results: columns.map(name => ({ name })) }; } };
    }
  };
}

test("read-only preflight accepts the complete reviewed registry schema", async () => {
  const db = fakeDb(required);
  const result = await inspectAgentRegistrySchema(db);
  assert.equal(result.ok, true);
  assert.deepEqual(result.missingColumns, []);
  assert.deepEqual(db.calls, ["PRAGMA table_info(agent_registry)"]);
});

test("preflight lists missing columns without writing to D1", async () => {
  const db = fakeDb(required.filter(name => name !== "output_schema_json" && name !== "enabled"));
  const result = await inspectAgentRegistrySchema(db);
  assert.equal(result.ok, false);
  assert.deepEqual(result.missingColumns, ["output_schema_json", "enabled"]);
  assert.deepEqual(db.calls, ["PRAGMA table_info(agent_registry)"]);
});

test("assert helper fails closed with a bounded schema error", async () => {
  const db = fakeDb(["id", "name"]);
  await assert.rejects(
    () => assertAgentRegistrySchema(db),
    error => error.code === "agent_registry_schema_incompatible" &&
      error.missingColumns.includes("enabled")
  );
});

test("requires a D1-compatible database binding", async () => {
  await assert.rejects(() => inspectAgentRegistrySchema(null), /database_binding_required/);
});
