import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(fileURLToPath(new URL("../packages/master-director/src/dispatcher.ts", import.meta.url)), "utf8");

test("dispatcher requires a project and resolves its workspace before agent execution", () => {
  assert.match(source, /A projectId is required for every dispatched task/);
  assert.match(source, /workspaces\.assertTaskScope\(projectId, task\.projectId/);
  assert.ok(source.indexOf("assertTaskScope") < source.indexOf("this.director.selectAgent"));
  assert.ok(source.indexOf("this.director.selectAgent(task)") < source.indexOf("return runAgent(agent, context)"));
});

test("dispatcher validates attempts and uses the common agent result validator", () => {
  assert.match(source, /Number\.isInteger\(context\.attempt\)/);
  assert.match(source, /context\.attempt < 1/);
  assert.match(source, /return runAgent\(agent, context\)/);
});
