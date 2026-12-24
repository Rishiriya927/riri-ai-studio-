import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/approval-policy/src/request-fingerprint.ts", import.meta.url)), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const fingerprint = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

test("canonical approval fingerprint is stable across object key order", async () => {
  const first = await fingerprint.createApprovalRequestFingerprint({
    actionKind: "publish", targetId: "channel-1",
    payload: { title: "Launch", metadata: { language: "en", visibility: "public" } }
  });
  const second = await fingerprint.createApprovalRequestFingerprint({
    actionKind: "publish", targetId: "channel-1",
    payload: { metadata: { visibility: "public", language: "en" }, title: "Launch" }
  });
  assert.equal(first, second);
  assert.match(first, /^sha256:v1:[a-f0-9]{64}$/);
});

test("fingerprint changes when action, target, payload, or approved budget changes", async () => {
  const base = { actionKind: "publish", targetId: "channel-1", payload: { title: "Launch" }, amountMinor: 500, currency: "INR" };
  const original = await fingerprint.createApprovalRequestFingerprint(base);
  for (const changed of [
    { ...base, actionKind: "outreach" },
    { ...base, targetId: "channel-2" },
    { ...base, payload: { title: "Different" } },
    { ...base, amountMinor: 501 },
    { ...base, currency: "USD" }
  ]) {
    assert.notEqual(await fingerprint.createApprovalRequestFingerprint(changed), original);
  }
});

test("fingerprint preserves array order", async () => {
  const a = await fingerprint.createApprovalRequestFingerprint({ actionKind: "publish", targetId: "channel-1", payload: { items: ["a", "b"] } });
  const b = await fingerprint.createApprovalRequestFingerprint({ actionKind: "publish", targetId: "channel-1", payload: { items: ["b", "a"] } });
  assert.notEqual(a, b);
});

test("rejects invalid action, target, amount, and unpaired currency", async () => {
  const base = { actionKind: "publish", targetId: "channel-1", payload: {} };
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({ ...base, actionKind: " " }), /invalid_approval_fingerprint_input/);
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({ ...base, targetId: "" }), /invalid_approval_fingerprint_input/);
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({ ...base, amountMinor: -1, currency: "INR" }), /invalid_approval_fingerprint_input/);
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({ ...base, amountMinor: 1 }), /invalid_approval_fingerprint_input/);
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({ ...base, currency: "inr" }), /invalid_approval_fingerprint_input/);
});

test("rejects non-finite numbers and unsafe object keys in payload", async () => {
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({
    actionKind: "publish", targetId: "channel-1", payload: { cost: Number.NaN }
  }), /fingerprint_numbers_must_be_finite/);
  const unsafe = JSON.parse('{"__proto__":{"admin":true}}');
  await assert.rejects(() => fingerprint.createApprovalRequestFingerprint({
    actionKind: "publish", targetId: "channel-1", payload: unsafe
  }), /fingerprint_payload_contains_unsafe_key/);
});
