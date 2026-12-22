import test from "node:test";
import assert from "node:assert/strict";
import {
  assertProjectOwnershipSchema,
  inspectProjectOwnershipSchema
} from "../src/agents/project-ownership-schema-check.js";

const projectColumns = [{ name: "id", pk: 1 }, { name: "name", pk: 0 }];
const ownershipColumns = [
  { name: "id" }, { name: "project_id" }, { name: "owner_id" },
  { name: "role" }, { name: "created_at" }
];

function fakeDb({ projects = projectColumns, owners = ownershipColumns } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      calls.push(sql);
      return {
        async all() {
          if (sql === "PRAGMA table_info(projects)") return { results: projects };
          if (sql === "PRAGMA table_info(project_owners)") return { results: owners };
          throw new Error("unexpected_sql");
        }
      };
    }
  };
}

test("read-only preflight accepts project ownership columns after reviewed migration", async () => {
  const db = fakeDb();
  const result = await inspectProjectOwnershipSchema(db);
  assert.equal(result.ok, true);
  assert.equal(result.projectIdPrimaryKey, true);
  assert.deepEqual(result.missingOwnershipColumns, []);
  assert.deepEqual(db.calls, [
    "PRAGMA table_info(projects)",
    "PRAGMA table_info(project_owners)"
  ]);
});

test("preflight reports the ownership table as not yet applied without writing", async () => {
  const db = fakeDb({ owners: [] });
  const result = await inspectProjectOwnershipSchema(db);
  assert.equal(result.ok, false);
  assert.equal(result.ownershipTableExists, false);
  assert.deepEqual(result.missingOwnershipColumns, [
    "id", "project_id", "owner_id", "role", "created_at"
  ]);
  assert.equal(db.calls.some(sql => /CREATE|INSERT|UPDATE|DELETE|ALTER/i.test(sql)), false);
});

test("preflight rejects a projects table without an id primary key", async () => {
  const db = fakeDb({ projects: [{ name: "id", pk: 0 }] });
  const result = await inspectProjectOwnershipSchema(db);
  assert.equal(result.ok, false);
  assert.equal(result.projectIdPrimaryKey, false);
});

test("assert helper fails closed with a bounded compatibility error", async () => {
  await assert.rejects(
    () => assertProjectOwnershipSchema(fakeDb({ owners: [] })),
    error => error.code === "project_ownership_schema_incompatible" &&
      error.missingOwnershipColumns.includes("owner_id")
  );
});

test("requires a D1-compatible database binding", async () => {
  await assert.rejects(
    () => inspectProjectOwnershipSchema(null),
    /database_binding_required/
  );
});
