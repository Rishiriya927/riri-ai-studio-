import test from "node:test";
import assert from "node:assert/strict";
import { createGitHubDeveloperAdapter } from "../src/agents/github-developer-adapter.js";

const sha = "a".repeat(40);
const encoded = value => btoa(unescape(encodeURIComponent(value)));
function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, async json() { return body; } };
}
function task(projectId = "riri-6", files = ["README.md"]) {
  return { context: { projectId }, input: { objective: "Inspect repository", files } };
}

test("fails closed when the read-only GitHub token is unavailable", () => {
  assert.equal(createGitHubDeveloperAdapter({}), null);
});

test("reads only the fixed RiRi development branch and requested bounded files", async () => {
  const calls = [];
  const adapter = createGitHubDeveloperAdapter({ GITHUB_READ_TOKEN: "read-only-token" }, async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/branches/riri-6.0-development")) return response({ commit: { sha } });
    return response({ type: "file", size: 8, content: encoded("hello\nworld") });
  });
  const result = await adapter(task());
  assert.equal(result.status, "completed");
  assert.equal(result.evidence.length, 2);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.options.method === "GET"));
  assert.ok(calls.every(call => call.url.includes("Rishiriya927/riri-ai-studio-")));
  assert.ok(calls.every(call => call.url.includes("riri-6.0-development")));
});

test("blocks cross-project access before any provider request", async () => {
  let calls = 0;
  const adapter = createGitHubDeveloperAdapter({ GITHUB_READ_TOKEN: "read-only-token" }, async () => {
    calls++;
    throw new Error("should_not_call");
  });
  const result = await adapter(task("banking-app"));
  assert.equal(result.status, "blocked");
  assert.equal(result.blockedReason, "project_scope_mismatch");
  assert.equal(calls, 0);
});

test("rejects traversal paths and oversized file lists before provider requests", async () => {
  let calls = 0;
  const adapter = createGitHubDeveloperAdapter({ GITHUB_READ_TOKEN: "read-only-token" }, async () => {
    calls++;
    return response({ commit: { sha } });
  });
  const traversal = await adapter(task("riri-6", ["../secrets"]));
  const tooMany = await adapter(task("riri-6", Array.from({ length: 11 }, (_, i) => "file-" + i)));
  assert.equal(traversal.blockedReason, "invalid_file_scope");
  assert.equal(tooMany.blockedReason, "invalid_file_scope");
  assert.equal(calls, 0);
});

test("propagates provider errors to the task executor for sanitization", async () => {
  const adapter = createGitHubDeveloperAdapter({ GITHUB_READ_TOKEN: "read-only-token" }, async () => {
    throw new Error("sensitive provider detail");
  });
  await assert.rejects(() => adapter(task()), /sensitive provider detail/);
});
