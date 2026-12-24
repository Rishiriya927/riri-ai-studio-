export interface D1RunResult {
  success: boolean;
  meta?: { changes?: number };
}
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run<T = unknown>(): Promise<D1RunResult & { results?: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<D1RunResult & { results?: T[] }>;
}
export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1RunResult[]>;
}
export interface CreditDebitInput {
  id: string;
  accountId: string;
  amount: number;
  referenceType: string;
  referenceId: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}
export interface CreditDebitResult { inserted: boolean; }
function assertText(value: string, field: string): void {
  if (!value.trim()) throw new Error(`${field} is required`);
}
/**
 * D1 persistence helpers. Debit is one conditional INSERT...SELECT statement:
 * the balance check and ledger insert occur atomically in SQLite. A unique
 * reference index makes retries idempotent. Requires migrations 0001-0004.
 */
export class D1CreditLedgerRepository {
  constructor(private readonly db: D1DatabaseLike) {}
  async getBalance(accountId: string): Promise<number> {
    assertText(accountId, "Account id");
    const row = await this.db.prepare(
      "SELECT COALESCE(SUM(CASE WHEN entry_type IN ('grant','credit','reversal') THEN amount ELSE -amount END),0) AS balance FROM credit_ledger WHERE account_id = ?"
    ).bind(accountId).first<{ balance: number }>();
    const balance = Number(row?.balance ?? 0);
    if (!Number.isSafeInteger(balance)) throw new Error("Stored credit balance is invalid");
    return balance;
  }
  async debit(input: CreditDebitInput): Promise<CreditDebitResult> {
    for (const [value, field] of [[input.id,"Entry id"],[input.accountId,"Account id"],[input.referenceType,"Reference type"],[input.referenceId,"Reference id"],[input.reason,"Reason"],[input.createdBy,"Actor"],[input.createdAt,"Timestamp"]] as const) assertText(value,field);
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error("Debit amount must be a positive safe integer");
    if (!Number.isFinite(Date.parse(input.createdAt))) throw new Error("Invalid ledger timestamp");
    const result = await this.db.prepare(
      "INSERT INTO credit_ledger (id, account_id, entry_type, amount, reference_type, reference_id, reason, created_by, created_at) SELECT ?, ?, 'debit', ?, ?, ?, ?, ?, ? WHERE COALESCE((SELECT SUM(CASE WHEN entry_type IN ('grant','credit','reversal') THEN amount ELSE -amount END) FROM credit_ledger WHERE account_id = ?),0) >= ? ON CONFLICT(account_id, reference_type, reference_id, entry_type) DO NOTHING"
    ).bind(input.id,input.accountId,input.amount,input.referenceType,input.referenceId,input.reason,input.createdBy,input.createdAt,input.accountId,input.amount).run();
    if (!result.success) throw new Error("Credit ledger write failed");
    if ((result.meta?.changes ?? 0) === 1) return { inserted: true };
    const existing = await this.db.prepare(
      "SELECT id, amount FROM credit_ledger WHERE account_id = ? AND reference_type = ? AND reference_id = ? AND entry_type = 'debit'"
    ).bind(input.accountId,input.referenceType,input.referenceId).first<{id:string;amount:number}>();
    if (existing) {
      if (existing.amount !== input.amount) throw new Error("Idempotency reference was reused with a different debit amount");
      return { inserted: false };
    }
    throw new Error("Insufficient RiRi Credits");
  }
}
