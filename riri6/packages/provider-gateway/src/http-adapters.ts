import type { ProviderAdapter, ProviderRequest, ProviderResponse } from "./index";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function safeJson(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Provider input must be an object");
  }
  return value as Record<string, unknown>;
}

function assertGetOnly(request: ProviderRequest): void {
  const input = safeJson(request.input);
  if (input.method !== "GET") {
    throw new Error("Only read-only GET operations are permitted; an explicit GET method is required.");
  }
}

export interface GitHubReadOnlyConfig {
  repository: string;
  branch: string;
}

export interface CloudflareReadOnlyConfig {
  accountId: string;
  workerScript: string;
}

export class GitHubReadOnlyAdapter implements ProviderAdapter {
  readonly id = "github-readonly";
  constructor(
    private readonly token: string,
    private readonly config: GitHubReadOnlyConfig,
    private readonly fetcher: FetchLike = fetch
  ) {
    if (!token.trim()) throw new Error("GitHub token is required");
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(config.repository) || !config.branch.trim()) {
      throw new Error("A valid project-scoped GitHub repository and branch are required");
    }
  }

  supports(operation: string): boolean {
    return ["github.repo", "github.branch", "github.recent-commits", "github.pull-requests", "github.workflow-runs"].includes(operation);
  }

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    assertGetOnly(request);
    const repository = this.config.repository.split("/").map(encodeURIComponent).join("/");
    const branch = encodeURIComponent(this.config.branch);
    const pathByOperation: Record<string, string> = {
      "github.repo": `/repos/${repository}`,
      "github.branch": `/repos/${repository}/branches/${branch}`,
      "github.recent-commits": `/repos/${repository}/commits?sha=${branch}&per_page=5`,
      "github.pull-requests": `/repos/${repository}/pulls?state=open&per_page=10`,
      "github.workflow-runs": `/repos/${repository}/actions/runs?branch=${branch}&per_page=10`,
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
  constructor(
    private readonly token: string,
    private readonly config: CloudflareReadOnlyConfig,
    private readonly fetcher: FetchLike = fetch
  ) {
    if (!token.trim() || !/^[a-f0-9]{32}$/i.test(config.accountId) ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(config.workerScript)) {
      throw new Error("A valid project-scoped Cloudflare token, account and Worker name are required");
    }
  }

  supports(operation: string): boolean {
    return ["cloudflare.workers", "cloudflare.worker-deployments"].includes(operation);
  }

  async execute(request: ProviderRequest): Promise<ProviderResponse> {
    assertGetOnly(request);
    const account = encodeURIComponent(this.config.accountId);
    const script = encodeURIComponent(this.config.workerScript);
    const pathByOperation: Record<string, string> = {
      "cloudflare.workers": `/accounts/${account}/workers/scripts`,
      "cloudflare.worker-deployments": `/accounts/${account}/workers/scripts/${script}/deployments`,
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
