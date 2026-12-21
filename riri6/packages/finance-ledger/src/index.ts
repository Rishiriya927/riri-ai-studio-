export type CreditEntryType = "grant" | "debit" | "credit" | "adjustment" | "reversal";

export interface CreditLedgerEntry {
  id: string;
  accountId: string;
  entryType: CreditEntryType;
  /** Positive integer RiRi Credits; never currency minor units. */
  amount: number;
  referenceType?: string;
  referenceId?: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface ProviderUsageRecord {
  id: string;
  taskId?: string;
  provider: string;
  model?: string;
  operation: string;
  inputUnits?: number;
  outputUnits?: number;
  /** Actual/estimated monetary cost in minor currency units (paise for INR). */
  costMinor?: number;
  currency: string;
  status: "estimated" | "recorded" | "failed" | "refunded";
  providerRequestId?: string;
  createdAt: string;
}

function positiveSafeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${field} must be a positive safe integer`);
  }
}

/**
 * Pure ledger helpers. Persistence, account authorization, concurrency control,
 * and unique constraints belong to the D1 repository layer.
 */
export function validateCreditEntry(entry: CreditLedgerEntry): void {
  if (!entry.id.trim() || !entry.accountId.trim() || !entry.createdBy.trim()) {
    throw new Error("Ledger id, accountId and createdBy are required");
  }
  positiveSafeInteger(entry.amount, "Credit amount");
  if (!entry.reason.trim()) throw new Error("A ledger reason is required");
  if (entry.entryType === "reversal" && (!entry.referenceType || !entry.referenceId)) {
    throw new Error("A reversal must reference the original ledger entry");
  }
}

/** Balance is derived from immutable entries; callers must not overwrite balances directly. */
export function calculateCreditBalance(entries: CreditLedgerEntry[], accountId: string): number {
  if (!accountId.trim()) throw new Error("Account id is required");
  let balance = 0;
  for (const entry of entries) {
    validateCreditEntry(entry);
    if (entry.accountId !== accountId) continue;
    if (entry.entryType === "grant" || entry.entryType === "credit" || entry.entryType === "reversal") {
      balance += entry.amount;
    } else {
      balance -= entry.amount;
    }
    if (!Number.isSafeInteger(balance)) throw new Error("Credit balance exceeds safe integer range");
  }
  return balance;
}

/** Validate a debit against the current derived balance before persisting it. */
export function assertSufficientCredits(
  entries: CreditLedgerEntry[],
  accountId: string,
  debitAmount: number,
): void {
  positiveSafeInteger(debitAmount, "Debit amount");
  const balance = calculateCreditBalance(entries, accountId);
  if (debitAmount > balance) throw new Error("Insufficient RiRi Credits");
}

/** Provider spend is money, not RiRi Credits. Keep it in a separate usage ledger. */
export function validateProviderUsage(record: ProviderUsageRecord): void {
  if (!record.id.trim() || !record.provider.trim() || !record.operation.trim()) {
    throw new Error("Usage id, provider and operation are required");
  }
  if (!/^[A-Z]{3}$/.test(record.currency)) throw new Error("Currency must be a three-letter uppercase code");
  for (const [field, value] of [["inputUnits", record.inputUnits], ["outputUnits", record.outputUnits], ["costMinor", record.costMinor]] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new Error(`${field} must be a non-negative safe integer`);
    }
  }
}

/** Build a stable fingerprint to detect duplicate provider callbacks before persistence. */
export function providerUsageFingerprint(record: ProviderUsageRecord): string {
  validateProviderUsage(record);
  return [
    record.provider,
    record.providerRequestId ?? record.id,
    record.operation,
    record.currency,
    record.costMinor ?? "",
    record.status,
  ].join(":");
}
