import test from "node:test";
import assert from "node:assert/strict";
import Worker from "../src/index.js";

test("scheduled handler does not start queued execution unless the new flag is enabled", async () => {
  const waits = [];
  const dbCalls = [];
  const env = {
    RIRI6_DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                dbCalls.push({ sql, args });
                return { allowed: 1 };
              }
            };
          }
        };
      }
    }
  };
  await Worker.scheduled({}, env, { waitUntil(promise) { waits.push(promise); } });
  await Promise.all(waits);
  assert.equal(dbCalls.length, 0);
});

test("scheduled handler wires the separately opted-in read-only queue worker", async () => {
  const waits = [];
  const dbCalls = [];
  const env = {
    OWNER_ID: "owner-1",
    AGENT_SCHEDULED_EXECUTION_ENABLED: "true",
    AGENT_READONLY_EXECUTION_ENABLED: "true",
    RIRI6_DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                dbCalls.push({ sql, args });
                if (sql.includes("project_owners")) return { allowed: 1 };
                if (sql.startsWith("UPDATE agent_tasks")) return null;
                return null;
              }
            };
          }
        };
      }
    }
  };
  await Worker.scheduled({}, env, { waitUntil(promise) { waits.push(promise); } });
  await Promise.all(waits);
  assert.ok(dbCalls.some(call => call.sql.includes("FROM project_owners")));
  assert.ok(dbCalls.some(call => call.sql.startsWith("UPDATE agent_tasks")));
  const claim = dbCalls.find(call => call.sql.startsWith("UPDATE agent_tasks"));
  assert.ok(claim.sql.includes("json_extract"));
  assert.equal(claim.args[5], "owner-1");
});
