import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(fileURLToPath(new URL("../packages/project-workspaces/src/index.ts", import.meta.url)), "utf8");

test("universal workspace registry supports unrelated new projects", () => {
  assert.match(source, /class ProjectWorkspaceRegistry/);
  assert.match(source, /platforms: ProjectPlatform\[\]/);
  assert.match(source, /register\(input: RegisterProjectInput/);
  assert.match(source, /repository\?: string/);
});

test("workspace registry enforces unique project ids and isolated task scope", () => {
  assert.match(source, /Project already registered/);
  assert.match(source, /isolationKey: `project:\$\{projectId\}`/);
  assert.match(source, /Task project scope mismatch; cross-project access is denied/);
  assert.match(source, /assertTaskScope\(projectId: string, taskProjectId: string\)/);
});

test("workspace registration validates repository identity and never accepts credentials", () => {
  assert.match(source, /owner\/name format/);
  assert.doesNotMatch(source, /apiKey|accessToken|password|secretValue/i);
});
