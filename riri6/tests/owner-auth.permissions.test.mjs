import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/owner-auth/src/permissions.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
const { isAuthorized, requirePermission } = await import(moduleUrl);
const owner = { subjectId: "owner-1", kind: "owner", permissions: ["owner:read", "approval:decide"], mfaVerified: true };
const agent = { subjectId: "agent-1", kind: "agent", permissions: ["tasks:read:assigned", "tasks:execute:assigned"], mfaVerified: false };

test("MFA-verified owner receives only explicitly granted owner permissions", () => {
  assert.equal(isAuthorized(owner, "owner:read"), true);
  assert.equal(isAuthorized(owner, "approval:decide"), true);
  assert.equal(isAuthorized(owner, "owner:write"), false);
});
test("owner permission denied until MFA is verified", () => {
  assert.equal(isAuthorized({ ...owner, mfaVerified: false }, "owner:read"), false);
});
test("agent can access assigned-task permissions but cannot escalate", () => {
  assert.equal(isAuthorized(agent, "tasks:read:assigned"), true);
  assert.equal(isAuthorized(agent, "tasks:execute:assigned"), true);
  assert.equal(isAuthorized(agent, "owner:read"), false);
  assert.equal(isAuthorized(agent, "approval:decide"), false);
});
test("missing, malformed and unknown grants fail closed", () => {
  assert.equal(isAuthorized(null, "owner:read"), false);
  assert.equal(isAuthorized({ ...owner, subjectId: " " }, "owner:read"), false);
  assert.equal(isAuthorized({ ...owner, permissions: ["owner:root"] }, "owner:read"), false);
  assert.equal(isAuthorized(owner, "owner:root"), false);
  assert.equal(isAuthorized({ ...owner, kind: "superuser" }, "owner:read"), false);
});
test("requirePermission throws Forbidden on denied permission", () => {
  assert.throws(() => requirePermission(agent, "approval:decide"), /Forbidden/);
  assert.doesNotThrow(() => requirePermission(owner, "approval:decide"));
});
