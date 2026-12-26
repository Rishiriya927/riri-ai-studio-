import test from "node:test";
import assert from "node:assert/strict";
import { bootstrapFirstOwner } from "../src/auth/first-owner-bootstrap.js";

const OWNER_ID = "ri6-owner";
const TOKEN = "A".repeat(43);
const PASSWORD = "Correct-Horse-Battery-42!";

function makeDb() {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      const statement = { sql, values: [] };
      statements.push(statement);
      return {
        bind(...values) {
          statement.values = values;
          return statement;
        }
      };
    },
    async batch(batchStatements) {
      assert.equal(batchStatements.length, statements.length);
      for (const statement of statements) {
        const placeholders = [...statement.sql.matchAll(/\?/g)].length;
        assert.equal(statement.values.length, placeholders, "SQL bind count must match placeholders");
      }
      return statements.map((_, index) => ({
        success: true,
        meta: { changes: index === statements.length - 2 ? 0 : 1 }
      }));
    }
  };
}

test("first-owner bootstrap creates one atomic credential, permission and audit batch", async () => {
  const db = makeDb();
  const result = await bootstrapFirstOwner({
    RIRI6_DB: db,
    OWNER_ID,
    OWNER_BOOTSTRAP_TOKEN: TOKEN
  }, { bootstrapToken: TOKEN, password: PASSWORD });

  assert.equal(result, true);
  assert.equal(db.statements.length, 1 + 1 + 13 + 1 + 1);
  assert.match(db.statements[0].sql, /NOT EXISTS \(SELECT 1 FROM owner_credentials\)/);
  assert.match(db.statements[1].sql, /owner_credentials/);
  assert.ok(db.statements.slice(2, 15).every(statement => statement.sql.includes("owner_permission_grants")));
  assert.match(db.statements.at(-1).sql, /owner\.bootstrap\.completed/);
});

test("bootstrap rejects missing, malformed and mismatched tokens before touching D1", async () => {
  for (const [configured, supplied] of [
    [undefined, TOKEN],
    ["short", TOKEN],
    [TOKEN, "B".repeat(43)],
    [TOKEN, undefined]
  ]) {
    const db = makeDb();
    const result = await bootstrapFirstOwner({
      RIRI6_DB: db,
      OWNER_ID,
      OWNER_BOOTSTRAP_TOKEN: configured
    }, { bootstrapToken: supplied, password: PASSWORD });
    assert.equal(result, false);
    assert.equal(db.statements.length, 0);
  }
});

test("bootstrap rejects weak credentials and invalid owner IDs before touching D1", async () => {
  for (const [ownerId, password] of [
    [OWNER_ID, "short"],
    ["", PASSWORD],
    ["owner with spaces", PASSWORD]
  ]) {
    const db = makeDb();
    const result = await bootstrapFirstOwner({
      RIRI6_DB: db,
      OWNER_ID: ownerId,
      OWNER_BOOTSTRAP_TOKEN: TOKEN
    }, { bootstrapToken: TOKEN, password });
    assert.equal(result, false);
    assert.equal(db.statements.length, 0);
  }
});
