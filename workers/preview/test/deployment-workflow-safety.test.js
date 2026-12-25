import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(
  new URL("../../../.github/workflows/preview-worker-validation.yml", import.meta.url),
  "utf8",
);

test("preview validation is manual and restricted to the development branch", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /push:/);
  assert.match(workflow, /- riri-6\\.0-development/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/riri-6\.0-development'/);
  assert.match(workflow, /ref: riri-6\.0-development/);
  assert.match(workflow, /GITHUB_REPOSITORY.*Rishiriya927\/riri-ai-studio-/);
});

test("preview validation targets only the staging Worker and D1 database", () => {
  assert.match(workflow, /name = "riri6-api-preview"/);
  assert.match(workflow, /database_name = "riri6-staging-business-db"/);
  assert.match(workflow, /a562212b-0b2e-4dea-94df-1f6f6133007d/);
  assert.match(workflow, /Production database configuration is forbidden/);
});

test("workflow performs a dry-run build and contains no deployment command", () => {
  assert.match(workflow, /wrangler@4 deploy --dry-run/);
  assert.match(workflow, /No Worker version was deployed/);
  assert.doesNotMatch(workflow, /wrangler(?:\.exe)? deploy(?![^\n]*--dry-run)/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN|wrangler versions deploy/);
});
