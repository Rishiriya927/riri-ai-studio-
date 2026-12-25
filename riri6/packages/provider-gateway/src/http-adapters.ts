import type { ProviderAdapter, ProviderRequest, ProviderResponse } from "./index";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const GITHUB_REPO = "Rishiriya927/riri-ai-studio-";
const GITHUB_BRANCH = "riri-6.0-development";

function safeJson(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Provider input must be an object");
  }
  return value as Record<string, unknown>;
}

function assertGetOnly(request: ProviderRequest): void {
  const input = safeJson(request.input);
  if (input.method !== undefined && input.method !== "GET") {
    throw new Error("Only read-only GET operations are permitted by this adapter");
  }
}

export class GitHubReadOnlyAdapter implements ProviderAdapter {
  readonly id = "github-readonly";
  constructor(private readonly token: string, private readonly fetcher: FetchLike = fetch) {
    if (!token.trim()) throw new Error("GitHub token is required");
  }

  supports(operation: string): boolean {
    return ["github.repo", "github.branch", "github.recent-commits", "github.pull-requests", "github.workflow-runs"].includes(operation);
  }

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    assertGetOnly(request);
    const input = safeJson(request.input);
    const pathByOperation: Record<string, string> = {
      "github.repo": `/repos/${GITHUB_REPO}`,
      "github.branch": `/repos/${GITHUB_REPO}/branches/${GITHUB_BRANCH}`,
      "github.recent-commits": `/repos/${GITHUB_REPO}/commits?sha=${GITHUB_BRANCH}&per_page=5`,
      "github.pull-requests": `/repos/${GITHUB_REPO}/pulls?state=open&per_page=10`,
      "github.workflow-runs": `/repos/${GITHUB_REPO}/actions/runs?branch=${GITHUB_BRANCH}&per_page=10`,
    };
    if (!pathByOperation[request.operation]) throw new Error("Unsupported GitHub operation");
    const response = await this.fetcher("https://api.github.com" + pathByOperation[request.operation], {
      method: "GET",
      headers: { authorization: `Bearer ${this.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return { provider: this.id, status: "failed", error: `GitHub read failed with HTTP ${response.status}` };
    return { provider: this.id, status: "succeeded", output: body, estimatedCostMinor: 0, currency: "INR" };
  }
}

export class CloudflareReadOnlyAdapter implements ProviderAdapter {
  readonly id = "cloudflare-readonly";
  constructor(private readonly token: string, private readonly accountId: string, private readonly fetcher: FetchLike = fetch) {
    if (!token.trim() || !accountId.trim()) throw new Error("Cloudflare token and account id are required");
  }

  supports(operation: string): boolean {
    return ["cloudflare.workers", "cloudflare.worker-deployments"].includes(operation);
  }

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    assertGetOnly(request);
    const pathByOperation: Record<string, string> = {
      "cloudflare.workers": `/accounts/${encodeURIComponent(this.accountId)}/workers/scripts`,
      "cloudflare.worker-deployments": `/accounts/${encodeURIComponent(this.accountId)}/workers/scripts/riri6-api-preview/deployments`,
    };
    const path = pathByOperation[request.operation];
    if (!path) throw new Error("Unsupported Cloudflare operation");
    const response = await this.fetcher("https://api.cloudflare.com/client/v4" + path, {
      method: "GET",
      headers: { authorization: `Bearer ${this.token}`, accept: "application/json" },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return { provider: this.id, status: "failed", error: `Cloudflare read failed with HTTP ${response.status}` };
    return { provider: this.id, status: "succeeded", output: body, estimatedCostMinor: 0, currency: "INR" };
  }
}
