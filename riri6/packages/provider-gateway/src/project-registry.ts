import { CloudflareReadOnlyAdapter, GitHubReadOnlyAdapter } from "./http-adapters";
import { ProviderGateway } from "./index";

export interface ProjectProviderEnvironment {
  /** Project-specific secrets. Never use a shared token across project boundaries. */
  RIRI6_GITHUB_READ_TOKEN?: string;
  RIRI6_CLOUDFLARE_READ_TOKEN?: string;
  RIRI6_CLOUDFLARE_ACCOUNT_ID?: string;
  BANKSAATHI_GITHUB_READ_TOKEN?: string;
}

interface ProjectProviderDefinition {
  github?: { repository: string; branch: string };
  cloudflare?: { workerScript: string };
}

/**
 * Trusted, code-owned resource registry. User task metadata cannot select a
 * repository, branch, account, or Worker. Unknown projects are intentionally
 * planner-only until their isolated resources are reviewed and registered.
 */
const PROJECT_PROVIDER_REGISTRY: Readonly<Record<string, ProjectProviderDefinition>> = {
  "bank-saathi": {
    github: {
      repository: "Rishiriya927/bank-saathi",
      branch: "bank-saathi-development",
    },
  },
  "riri-6": {
    github: {
      repository: "Rishiriya927/riri-ai-studio-",
      branch: "riri-6.0-development",
    },
    cloudflare: {
      workerScript: "riri6-api-preview",
    },
  },
};

export interface ProjectProviderRuntime {
  providers?: ProviderGateway;
  agentIds: string[];
  configuredProviders: string[];
}

export function createProjectProviderRuntime(
  projectId: string,
  env: ProjectProviderEnvironment,
  fetcher: typeof fetch = fetch,
): ProjectProviderRuntime {
  const definition = PROJECT_PROVIDER_REGISTRY[projectId];
  if (!definition) {
    return { agentIds: ["project-planner"], configuredProviders: [] };
  }

  const adapters = [];
  const agentIds = ["project-planner"];
  const configuredProviders: string[] = [];

  const githubToken = projectId === "bank-saathi"
    ? env.BANKSAATHI_GITHUB_READ_TOKEN
    : projectId === "riri-6" ? env.RIRI6_GITHUB_READ_TOKEN : undefined;
  if (definition.github && typeof githubToken === "string" && githubToken.trim().length >= 10) {
    adapters.push(new GitHubReadOnlyAdapter(githubToken, definition.github, fetcher));
    agentIds.push("github-developer");
    configuredProviders.push("github-readonly");
  }

  if (definition.cloudflare && typeof env.RIRI6_CLOUDFLARE_READ_TOKEN === "string" &&
      env.RIRI6_CLOUDFLARE_READ_TOKEN.trim().length >= 10 &&
      typeof env.RIRI6_CLOUDFLARE_ACCOUNT_ID === "string") {
    adapters.push(new CloudflareReadOnlyAdapter(
      env.RIRI6_CLOUDFLARE_READ_TOKEN,
      { accountId: env.RIRI6_CLOUDFLARE_ACCOUNT_ID, workerScript: definition.cloudflare.workerScript },
      fetcher,
    ));
    agentIds.push("cloudflare-devops");
    configuredProviders.push("cloudflare-readonly");
  }

  return {
    providers: adapters.length ? new ProviderGateway(adapters) : undefined,
    agentIds,
    configuredProviders,
  };
}
