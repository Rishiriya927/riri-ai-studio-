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


import { publicAgentRuntimeStatus } from "../src/agents/registry.js";

test("public runtime status distinguishes disabled execution from provider configuration", () => {
  const status = publicAgentRuntimeStatus({});
  assert.equal(status.execution.enabled, false);
  assert.equal(status.execution.state, "disabled");
  assert.equal(status.scheduledChecks.enabled, false);
  assert.equal(status.providers.github.configured, false);
  assert.equal(status.providers.cloudflare.configured, false);
  const serialized = JSON.stringify(status);
  assert.equal(serialized.includes("GITHUB_READ_TOKEN"), false);
  assert.equal(serialized.includes("CLOUDFLARE_READ_TOKEN"), false);
});

test("public runtime status reports readiness booleans without exposing credentials", () => {
  const status = publicAgentRuntimeStatus({
    AGENT_READONLY_EXECUTION_ENABLED: "true",
    DEVOPS_READONLY_CHECKS_ENABLED: "true",
    DEVOPS_AUTONOMY_ENABLED: "false",
    OWNER_ID: "owner-1",
    RIRI6_APP_ORIGIN: "https://riri6-staging.pages.dev",
    RIRI6_DB: {},
    GITHUB_READ_TOKEN: "github-read-token-value",
    CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-value",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef"
  });
  assert.equal(status.execution.enabled, true);
  assert.equal(status.scheduledChecks.enabled, true);
  assert.equal(status.taskLeaseRecovery.enabled, false);
  assert.equal(status.providers.github.configured, true);
  assert.equal(status.providers.cloudflare.configured, true);
  assert.equal(JSON.stringify(status).includes("read-token-value"), false);
});


test("developer catalog advertises only its wired read-only repository inspection capability", async () => {
  const { publicAgentCatalog } = await import("../src/agents/registry.js");
  const developer = publicAgentCatalog().find(agent => agent.id === "developer");
  assert.ok(developer);
  assert.equal(developer.status, "specification_ready");
  assert.deepEqual(developer.capabilities, ["repository_inspection"]);
  assert.match(developer.description, /read-only GitHub adapter/);
  assert.doesNotMatch(developer.description, /implements|pull-request-ready patches/i);
});
