import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDependencyWave, canPersistTaskResult } from "../src/agents/task-result-gate.js";

test("waits for missing and in-progress dependencies", () => {
  const result = evaluateDependencyWave(["a", "b"], { a: { status: "succeeded", evidenceVerified: true }, b: { status: "running" } });
  assert.equal(result.ready, false);
  assert.equal(result.state, "waiting");
  assert.deepEqual(result.waitingFor, ["b"]);
});

test("blocks failed or unverified dependencies", () => {
  const failed = evaluateDependencyWave(["a"], { a: { status: "failed" } });
  assert.equal(failed.state, "blocked");
  const unverified = evaluateDependencyWave(["a"], { a: { status: "succeeded", evidenceVerified: false } });
  assert.equal(unverified.state, "blocked");
});

test("allows next wave only after verified success", () => {
  const result = evaluateDependencyWave(["a", "b"], {
    a: { status: "succeeded", evidenceVerified: true },
    b: { status: "succeeded", evidenceVerified: true }
  });
  assert.equal(result.ready, true);
});

test("enforces legal result persistence transitions", () => {
  assert.equal(canPersistTaskResult("running", "succeeded"), true);
  assert.equal(canPersistTaskResult("queued", "succeeded"), false);
  assert.equal(canPersistTaskResult("succeeded", "running"), false);
});
