import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const sourcePath = new URL("../packages/finance-ledger/src/index.ts", import.meta.url);
const source = readFileSync(fileURLToPath(sourcePath), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const moduleUrl = "data:text/javascript;base64," + Buffer.from(compiled).toString("base64");
const ledger = await import(moduleUrl);

const base = {
  id: "entry-1", accountId: "owner", entryType: "grant", amount: 100,
  reason: "Initial test grant", createdBy: "owner", createdAt: "2026-12-21T00:00:00.000Z"
};

test("credit balance is derived from immutable grants, debits and credits", () => {
  const entries = [
    base,
    { ...base, id: "entry-2", entryType: "debit", amount: 35, reason: "Task usage" },
    { ...base, id: "entry-3", entryType: "credit", amount: 5, reason: "Adjustment" }
  ];
  assert.equal(ledger.calculateCreditBalance(entries, "owner"), 70);
  assert.equal(ledger.calculateCreditBalance(entries, "another-account"), 0);
});

test("debit guard rejects spending beyond available RiRi Credits", () => {
  assert.throws(() => ledger.assertSufficientCredits([base], "owner", 101), /Insufficient RiRi Credits/);
  assert.doesNotThrow(() => ledger.assertSufficientCredits([base], "owner", 100));
});

test("ledger rejects zero, negative and unsafe amounts", () => {
  assert.throws(() => ledger.validateCreditEntry({ ...base, amount: 0 }), /positive safe integer/);
  assert.throws(() => ledger.validateCreditEntry({ ...base, amount: -1 }), /positive safe integer/);
  assert.throws(() => ledger.validateCreditEntry({ ...base, amount: Number.MAX_SAFE_INTEGER + 1 }), /positive safe integer/);
});

test("reversal must reference its original ledger entry", () => {
  assert.throws(() => ledger.validateCreditEntry({ ...base, entryType: "reversal" }), /must reference/);
  assert.doesNotThrow(() => ledger.validateCreditEntry({
    ...base, entryType: "reversal", referenceType: "credit_ledger", referenceId: "entry-original"
  }));
});

test("provider money usage is validated separately from RiRi Credits", () => {
  const usage = {
    id: "usage-1", provider: "test-provider", operation: "video.generate",
    costMinor: 1299, currency: "INR", status: "recorded",
    createdAt: "2026-12-21T00:00:00.000Z"
  };
  assert.doesNotThrow(() => ledger.validateProviderUsage(usage));
  assert.throws(() => ledger.validateProviderUsage({ ...usage, costMinor: -1 }), /non-negative safe integer/);
  assert.throws(() => ledger.validateProviderUsage({ ...usage, currency: "rupees" }), /three-letter/);
});

test("provider usage fingerprint identifies provider request and billing dimensions", () => {
  const usage = {
    id: "usage-1", provider: "test-provider", providerRequestId: "request-9",
    operation: "image.generate", costMinor: 250, currency: "INR", status: "recorded",
    createdAt: "2026-12-21T00:00:00.000Z"
  };
  assert.equal(ledger.providerUsageFingerprint(usage), "test-provider:request-9:image.generate:INR:250:recorded");
});
