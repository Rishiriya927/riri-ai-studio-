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
  execute(request: ProviderRequest): Promise<ProviderResponse>;
}

export class ProviderGateway {
  constructor(private readonly adapters: ProviderAdapter[]) {}

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    if (!request.idempotencyKey.trim()) throw new Error("A stable idempotency key is required");
    const adapter = this.adapters.find((item) => item.supports(request.operation));
    if (!adapter) throw new Error(`No provider supports operation: ${request.operation}`);
    const response = await adapter.execute(request);
    if (response.estimatedCostMinor !== undefined && request.maxCostMinor !== undefined &&
        response.estimatedCostMinor > request.maxCostMinor) {
      return { provider: adapter.id, status: "failed", error: "Provider estimate exceeds configured cost limit." };
    }
    return response;
  }
}
