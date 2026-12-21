import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/video-generation/src/index.ts", import.meta.url)), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const video = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

const request = {
  id: "job-1", projectId: "project-1", sceneId: "scene-1", operation: "text_to_video",
  prompt: "A cinematic forest scene", durationSeconds: 8, resolution: "1080p",
  providerId: "mock-provider", idempotencyKey: "idem-1", maxCostMinor: 0, currency: "USD"
};
const adapter = {
  id: "mock-provider", supportedOperations: ["text_to_video"],
  async submit() { return { providerJobId: "remote-1" }; },
  async getStatus() { return { status: "processing" }; }
};

test("validates generation request limits and currency", () => {
  assert.doesNotThrow(() => video.validateVideoRequest(request));
  assert.throws(() => video.validateVideoRequest({ ...request, durationSeconds: 181 }), /duration/);
  assert.throws(() => video.validateVideoRequest({ ...request, currency: "usd" }), /Currency/);
});

test("coordinator prepares supported provider requests without submitting", () => {
  const coordinator = new video.VideoGenerationCoordinator();
  coordinator.register(adapter);
  assert.equal(coordinator.prepare(request).adapter.id, "mock-provider");
  assert.throws(() => coordinator.prepare({ ...request, id: "job-2" }), /Idempotency key/);
  assert.throws(() => coordinator.prepare({ ...request, providerId: "missing" }), /not registered/);
});

test("job lifecycle rejects illegal transitions and requires output on success", () => {
  const job = { requestId: "job-1", providerId: "mock-provider", status: "processing",
    attempts: 1, createdAt: "2026-12-21T00:00:00Z", updatedAt: "2026-12-21T00:00:00Z" };
  assert.throws(() => video.transitionVideoJob(job, "succeeded"), /output asset/);
  assert.throws(() => video.transitionVideoJob({ ...job, status: "failed" }, "processing"), /Invalid/);
  assert.equal(video.transitionVideoJob(job, "failed").status, "failed");
});

test("failed jobs retry only within configured attempt limit", () => {
  const job = { requestId: "job-1", providerId: "mock-provider", status: "failed",
    attempts: 1, createdAt: "2026-12-21T00:00:00Z", updatedAt: "2026-12-21T00:00:00Z" };
  assert.equal(video.retryVideoJob(job, 3).attempts, 2);
  assert.throws(() => video.retryVideoJob({ ...job, attempts: 3 }, 3), /not eligible/);
});
