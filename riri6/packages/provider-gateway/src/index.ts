export interface ProviderRequest {
  operation: string;
  input: Record<string, unknown>;
  idempotencyKey: string;
  maxCostMinor?: number;
  currency?: string;
}

export interface ProviderResponse {
  provider: string;
  status: "succeeded" | "failed";
  output?: unknown;
  estimatedCostMinor?: number;
  currency?: string;
  error?: string;
}

export interface ProviderAdapter {
  readonly id: string;
  supports(operation: string): boolean;
  /** Optional preflight estimate. If supplied, it is checked before any paid call. */
  estimateCost?(request: ProviderRequest): Promise<{ amountMinor: number; currency: string }>;
  execute(request: ProviderRequest): Promise<ProviderResponse>;
}

function stableValue(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return "[" + value.map(stableValue).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map((key) =>
    JSON.stringify(key) + ":" + stableValue(record[key])
  ).join(",") + "}";
}

/**
 * Provider gateway with explicit adapter selection, preflight budget checks and
 * process-local idempotency. No automatic paid fallback is performed.
 *
 * The idempotency cache is isolate-local only. A durable ledger/unique constraint
 * is required before using this for distributed or crash-safe billing.
 */
export class ProviderGateway {
  private readonly executions = new Map<string, { fingerprint: string; result: Promise<ProviderResponse> }>();

  constructor(private readonly adapters: ProviderAdapter[]) {
    const ids = adapters.map((adapter) => adapter.id);
    if (ids.some((id) => !id.trim()) || new Set(ids).size !== ids.length) {
      throw new Error("Provider adapter ids must be non-empty and unique");
    }
  }

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    if (!request.idempotencyKey.trim()) throw new Error("A stable idempotency key is required");
    if (!request.operation.trim()) throw new Error("Provider operation is required");
    if (request.maxCostMinor !== undefined &&
        (!Number.isSafeInteger(request.maxCostMinor) || request.maxCostMinor < 0)) {
      throw new Error("Maximum cost must be a non-negative safe integer in minor currency units");
    }

    const fingerprint = stableValue({
      operation: request.operation,
      input: request.input,
      maxCostMinor: request.maxCostMinor,
      currency: request.currency,
    });
    const existing = this.executions.get(request.idempotencyKey);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new Error("Idempotency key was already used with a different request");
      }
      return existing.result;
    }

    const adapter = this.adapters.find((item) => item.supports(request.operation));
    if (!adapter) throw new Error(`No provider supports operation: ${request.operation}`);

    const execution = this.executeWithAdapter(adapter, request);
    this.executions.set(request.idempotencyKey, { fingerprint, result: execution });
    return execution;
  }

  private async executeWithAdapter(
    adapter: ProviderAdapter,
    request: ProviderRequest,
  ): Promise<ProviderResponse> {
    if (adapter.estimateCost) {
      const estimate = await adapter.estimateCost(request);
      if (!Number.isSafeInteger(estimate.amountMinor) || estimate.amountMinor < 0) {
        throw new Error("Provider returned an invalid preflight cost estimate");
      }
      if (request.currency && estimate.currency !== request.currency) {
        throw new Error("Provider estimate currency does not match the requested currency");
      }
      if (request.maxCostMinor !== undefined && estimate.amountMinor > request.maxCostMinor) {
        return { provider: adapter.id, status: "failed", error: "Provider estimate exceeds configured cost limit.", estimatedCostMinor: estimate.amountMinor, currency: estimate.currency };
      }
    }

    const response = await adapter.execute(request);
    if (response.provider !== adapter.id) {
      throw new Error("Provider adapter returned a mismatched provider id");
    }
    if (response.estimatedCostMinor !== undefined &&
        (!Number.isSafeInteger(response.estimatedCostMinor) || response.estimatedCostMinor < 0)) {
      throw new Error("Provider returned an invalid cost amount");
    }
    if (request.currency && response.currency && response.currency !== request.currency) {
      throw new Error("Provider response currency does not match the requested currency");
    }
    if (response.estimatedCostMinor !== undefined && request.maxCostMinor !== undefined &&
        response.estimatedCostMinor > request.maxCostMinor) {
      return { provider: adapter.id, status: "failed", error: "Final provider cost exceeds configured cost limit.", estimatedCostMinor: response.estimatedCostMinor, currency: response.currency };
    }
    return response;
  }

  get cachedRequestCount(): number {
    return this.executions.size;
  }
}
