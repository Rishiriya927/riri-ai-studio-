import test from "node:test";
import assert from "node:assert/strict";
import {
  assertTaskLeaseSchema,
  inspectTaskLeaseSchema
} from "../src/agents/task-lease-schema-check.js";

const columns = [
  { name: "id" }, { name: "status" }, { name: "claim_token" },
  { name: "lease_expires_at" }, { name: "attempt_count" }
];
const indexColumns = [
  { seqno: 0, name: "status" },
  { seqno: 1, name: "lease_expires_at" },
  { seqno: 2, name: "attempt_count" }
];

function fakeDb({ table = columns, indexes = [{ name: "idx_agent_tasks_lease_recovery" }], indexInfo = indexColumns } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      calls.push(sql);
      return {
        async all() {
          if (sql === "PRAGMA table_info(agent_tasks)") return { results: table };
          if (sql === "PRAGMA index_list(agent_tasks)") return { results: indexes };
          if (sql === "PRAGMA index_info(idx_agent_tasks_lease_recovery)") return { results: indexInfo };
          throw new Error("unexpected_sql");
        }
      };
    }
  };
}

test("accepts the complete lease migration schema and ordered recovery index", async () => {
  const db = fakeDb();
  const result = await inspectTaskLeaseSchema(db);
  assert.equal(result.ok, true);
  assert.deepEqual(result.missingColumns, []);
  assert.equal(result.indexCompatible, true);
  assert.deepEqual(db.calls, [
    "PRAGMA table_info(agent_tasks)",
    "PRAGMA index_list(agent_tasks)",
    "PRAGMA index_info(idx_agent_tasks_lease_recovery)"
  ]);
});

test("reports missing lease columns without mutating the database", async () => {
  const db = fakeDb({ table: columns.filter(row => row.name !== "claim_token") });
  const result = await inspectTaskLeaseSchema(db);
  assert.equal(result.ok, false);
  assert.deepEqual(result.missingColumns, ["claim_token"]);
  assert.equal(db.calls.some(sql => /CREATE|INSERT|UPDATE|DELETE|ALTER/i.test(sql)), false);
});

test("fails when the recovery index is absent", async () => {
  const result = await inspectTaskLeaseSchema(fakeDb({ indexes: [] }));
  assert.equal(result.ok, false);
  assert.equal(result.indexPresent, false);
});

test("fails when index columns differ or are in the wrong order", async () => {
  const result = await inspectTaskLeaseSchema(fakeDb({
    indexInfo: [
      { seqno: 0, name: "lease_expires_at" },
      { seqno: 1, name: "status" },
      { seqno: 2, name: "attempt_count" }
    ]
  }));
  assert.equal(result.ok, false);
  assert.equal(result.indexCompatible, false);
});

test("assert helper fails closed with a bounded compatibility error", async () => {
  await assert.rejects(
    () => assertTaskLeaseSchema(fakeDb({ indexes: [] })),
    error => error.code === "task_lease_schema_incompatible" &&
      error.indexPresent === false
  );
});

test("requires a D1-compatible database binding", async () => {
  await assert.rejects(() => inspectTaskLeaseSchema(null), /database_binding_required/);
});
