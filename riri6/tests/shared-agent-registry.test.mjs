import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const registry = read("../packages/master-director/src/registry.ts");
const github = read("../agents/github-developer/src/index.ts");
const cloudflare = read("../agents/cloudflare-devops/src/index.ts");
const director = read("../packages/master-director/src/index.ts");

test("shared registry includes planner, GitHub developer and Cloudflare DevOps agents", () => {
  assert.match(registry, /registry\.register\(projectPlannerAgent\)/);
  assert.match(registry, /registry\.register\(githubDeveloperAgent\)/);
  assert.match(registry, /registry\.register\(cloudflareDevopsAgent\)/);
});

test("GitHub and Cloudflare agents require project scope and remain plan-only", () => {
  for (const source of [github, cloudflare]) {
    assert.match(source, /context\.task\.projectId\?\.trim\(\)/);
    assert.match(source, /mode: "plan-only"/);
    assert.match(source, /requiresApproval: false/);
    assert.match(source, /prohibitedWithoutApproval/);
  }
});

test("Master Director selects only registered capability-matched agents", () => {
  assert.match(director, /this\.registry\.list\(\)/);
  assert.match(director, /No registered agent matches this task/);
});
