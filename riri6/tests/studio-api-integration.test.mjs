import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const html = readFileSync(
  fileURLToPath(new URL("../apps/studio/index.html", import.meta.url)),
  "utf8"
);

test("Character Library and Scene Planner are scoped to a selected project", () => {
  assert.match(html, /id="characterProject"/);
  assert.match(html, /id="sceneProject"/);
  assert.match(html, /id="characterSelect"/);
  assert.match(html, /id="sceneSelect"/);
});

test("connected Studio loads and saves story, character and scene data through the story-project API", () => {
  assert.match(html, /apiBase\s*\+\s*'\/api\/story-projects\?projectId='/);
  assert.match(html, /apiBase\s*\+\s*'\/api\/story-projects'/);
  assert.match(html, /characters\s*,\s*scenes/);
  assert.match(html, /characterStatus/);
  assert.match(html, /sceneStatus/);
});

test("development bearer token stays in page memory and is cleared on disconnect", () => {
  assert.match(html, /let apiBase=''\s*,\s*apiToken=''/);
  assert.match(html, /apiToken=''\s*;\s*document\.getElementById\('apiToken'\)\.value=''/);
  assert.doesNotMatch(html, /localStorage\.(?:setItem|getItem)\([^)]*(?:apiToken|ownerToken)/i);
});
