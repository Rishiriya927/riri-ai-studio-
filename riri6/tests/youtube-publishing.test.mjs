import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/youtube-publishing/src/index.ts", import.meta.url)), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const publishing = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

const metadata = {
  title: "Baxter Adventure | Official Trailer", description: "An ancient mystery begins.",
  keywords: ["Baxter", "Adventure", "Animation"], language: "English",
  audience: "US, Canada, UK and Australia", visibility: "public",
  chapters: [{ timeSeconds: 0, title: "The Beginning" }, { timeSeconds: 45, title: "The Hidden Map" }],
  subtitles: [{ language: "en", assetId: "subtitle-en" }], thumbnailAssetId: "thumb-1"
};

test("valid publishing metadata passes limits and chapter ordering", () => {
  assert.doesNotThrow(() => publishing.validatePublishingMetadata(metadata));
  assert.throws(() => publishing.validatePublishingMetadata({ ...metadata, title: "x".repeat(101) }), /100 characters/);
  assert.throws(() => publishing.validatePublishingMetadata({
    ...metadata, chapters: [{ timeSeconds: 20, title: "Later" }, { timeSeconds: 10, title: "Earlier" }]
  }), /increasing/);
});

test("publishing checklist blocks missing media and disconnected channels", () => {
  const blocked = publishing.buildPublishingChecklist(metadata, false, false);
  assert.equal(blocked.ready, false);
  assert.equal(blocked.blockers.length, 2);
  const ready = publishing.buildPublishingChecklist(metadata, true, true);
  assert.equal(ready.ready, true);
});

test("missing thumbnail and subtitles produce warnings", () => {
  const result = publishing.buildPublishingChecklist({
    ...metadata, thumbnailAssetId: undefined, subtitles: []
  }, true, true);
  assert.equal(result.warnings.length, 2);
});

test("public publish intent creates an approval request, not a live publish", () => {
  const result = publishing.createPublishApprovalRequest({
    projectId: "baxter", channelId: "youtube-main", requestedBy: "owner",
    approvalId: "approval-123", metadata
  });
  assert.equal(result.metadata.visibility, "public");
  assert.equal(result.approvalId, "approval-123");
});
