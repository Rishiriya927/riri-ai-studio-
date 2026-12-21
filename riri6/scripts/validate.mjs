import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");
const api = read("apps/api-worker/src/index.ts");
const dashboard = read("apps/business-hq/index.html");
const initial = read("database/migrations/0001_initial.sql");
const approvalMigration = read("database/migrations/0002_approval_compatibility.sql");
const foundationMigration = read("database/migrations/0003_business_foundations.sql");
const contract = read("apps/api-worker/API.md");
const stagingRunbook = read("STAGING_RUNBOOK.md");

const checks = [
  ["API health route", api.includes('url.pathname === "/health"')],
  ["Speech generation preflight route validates saved voice selection", api.includes('url.pathname === "/api/audio-generation/preflight"') && api.includes("canGenerate: false")],
  ["API summary route", api.includes('url.pathname === "/api/owner/summary"')],
  ["Projects GET and POST routes", api.includes('url.pathname === "/api/projects"')],
  ["Tasks GET and POST routes", api.includes('url.pathname === "/api/tasks"')],
  ["Approvals GET and POST routes", api.includes('url.pathname === "/api/approvals"')],
  ["Approval decision route", api.includes('/decision$/i')],
  ["Audit log route", api.includes('url.pathname === "/api/audit-logs"')],
  ["Media upload route", api.includes('url.pathname === "/api/media"')],
  ["Authenticated private media content route", api.includes("mediaContentMatch") && api.includes("env.RIRI_MEDIA.get(asset.object_key)") && api.includes('"cache-control": "private, no-store, max-age=0"')],
  ["Private audio preview uses authenticated content fetch", dashboard.includes("data-play-media-asset") && dashboard.includes('Authorization:"Bearer "+token') && dashboard.includes("URL.createObjectURL(blob)")],
  ["Media upload persists private D1 asset metadata and checksum", api.includes("INSERT INTO media_assets") && api.includes("crypto.subtle.digest(\"SHA-256\"") && api.includes("await env.RIRI_MEDIA.delete(key)")],
  ["Media upload enforces streaming size limit", api.includes("readBodyLimited(request, maxBytes)") && api.includes("reader.cancel(\"Upload exceeds size limit\")")],
  ["Dashboard project form", dashboard.includes('id="projectForm"') && dashboard.includes('api("/api/projects"')],
  ["Dashboard media library upload and listing controls", dashboard.includes('id="uploadMediaBtn"') && dashboard.includes('id="loadMediaBtn"') && dashboard.includes('fetch(base+"/api/media"')],
  ["Dashboard media asset selection feeds Audio Studio", dashboard.includes('data-use-media-asset') && dashboard.includes('byId("audioTrackAsset").value=assetId')],
  ["Dashboard task form", dashboard.includes('id="taskForm"') && dashboard.includes('api("/api/tasks"')],
  ["Dashboard approval form", dashboard.includes('id="approvalForm"') && dashboard.includes('api("/api/approvals"')],
  ["Dashboard approval decision controls", dashboard.includes('data-decision="approved"')],
  ["Initial migration creates approvals table", /CREATE TABLE IF NOT EXISTS approvals/i.test(initial)],
  ["Approval compatibility migration adds action_type", /ADD COLUMN action_type/i.test(approvalMigration)],
  ["Approval compatibility migration adds title", /ADD COLUMN title/i.test(approvalMigration)],
  ["Foundation migration creates channels", /CREATE TABLE IF NOT EXISTS channels/i.test(foundationMigration)],
  ["Foundation migration creates clients", /CREATE TABLE IF NOT EXISTS clients/i.test(foundationMigration)],
  ["Foundation migration creates durable workflow runs", /CREATE TABLE IF NOT EXISTS workflow_runs/i.test(foundationMigration)],
  ["Foundation migration creates agent registry", /CREATE TABLE IF NOT EXISTS agent_registry/i.test(foundationMigration)],
  ["Foundation migration creates private media assets", /CREATE TABLE IF NOT EXISTS media_assets/i.test(foundationMigration)],
  ["Foundation migration separates provider usage", /CREATE TABLE IF NOT EXISTS provider_usage/i.test(foundationMigration)],
  ["Foundation migration creates internal credit ledger", /CREATE TABLE IF NOT EXISTS credit_ledger/i.test(foundationMigration)],
  ["Foundation migration records approval events", /CREATE TABLE IF NOT EXISTS approval_events/i.test(foundationMigration)],
  ["API contract documents media upload", /POST\s+`?\/api\/media`?/i.test(contract)],
  ["Staging runbook protects RiRi 5.0 production", stagingRunbook.includes("Keep RiRi 5.0") && stagingRunbook.toLowerCase().includes("never point staging at")],
  ["Staging runbook requires isolated D1 and R2", stagingRunbook.includes("riri6-staging-business-db") && stagingRunbook.includes("riri6-staging-media-storage")],
  ["Staging runbook documents mocked-test boundary", stagingRunbook.includes("mocked D1/R2 bindings") && stagingRunbook.includes("not real Cloudflare integration tests")],
];

let failed = 0;
for (const [label, passed] of checks) {
  process.stdout.write(`${passed ? "PASS" : "FAIL"}  ${label}\n`);
  if (!passed) failed++;
}

if (failed) {
  process.stderr.write(`\n${failed} validation check(s) failed.\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`\nAll ${checks.length} RiRi 6 validation checks passed.\n`);
}
