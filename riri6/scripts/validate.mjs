import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");
const api = read("apps/api-worker/src/index.ts");
const dashboard = read("apps/business-hq/index.html");
const initial = read("database/migrations/0001_initial.sql");
const approvalMigration = read("database/migrations/0002_approval_compatibility.sql");
const contract = read("apps/api-worker/API.md");

const checks = [
  ["API health route", api.includes('url.pathname === "/health"')],
  ["API summary route", api.includes('url.pathname === "/api/owner/summary"')],
  ["Projects GET and POST routes", api.includes('url.pathname === "/api/projects"')],
  ["Tasks GET and POST routes", api.includes('url.pathname === "/api/tasks"')],
  ["Approvals GET and POST routes", api.includes('url.pathname === "/api/approvals"')],
  ["Approval decision route", api.includes('/decision$/i')],
  ["Audit log route", api.includes('url.pathname === "/api/audit-logs"')],
  ["Media upload route", api.includes('url.pathname === "/api/media"')],
  ["Media upload enforces streaming size limit", api.includes("readBodyLimited(request, maxBytes)") && api.includes("reader.cancel(\"Upload exceeds size limit\")")],
  ["Dashboard project form", dashboard.includes('id="projectForm"') && dashboard.includes('api("/api/projects"')],
  ["Dashboard task form", dashboard.includes('id="taskForm"') && dashboard.includes('api("/api/tasks"')],
  ["Dashboard approval form", dashboard.includes('id="approvalForm"') && dashboard.includes('api("/api/approvals"')],
  ["Dashboard approval decision controls", dashboard.includes('data-decision="approved"')],
  ["Initial migration creates approvals table", /CREATE TABLE IF NOT EXISTS approvals/i.test(initial)],
  ["Approval compatibility migration adds action_type", /ADD COLUMN action_type/i.test(approvalMigration)],
  ["Approval compatibility migration adds title", /ADD COLUMN title/i.test(approvalMigration)],
  ["API contract documents media upload", /POST\s+`?\/api\/media`?/i.test(contract)],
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
