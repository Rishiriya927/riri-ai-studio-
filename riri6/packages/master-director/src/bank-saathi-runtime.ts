import type { AgentProviderGateway, AgentTask } from "../../shared-types/src/index";
import { createDefaultAgentRegistry } from "./registry";
import { MasterDirector } from "./index";

export const BANKSAATHI_PROJECT_ID = "bank-saathi";
export const BANKSAATHI_REPOSITORY = "Rishiriya927/bank-saathi";

const GITHUB_READ_ONLY_OPERATIONS = new Set([
  "github.repo",
  "github.branch",
  "github.recent-commits",
  "github.pull-requests",
  "github.workflow-runs",
]);

/**
 * Creates a project-scoped, read-only Director for BankSaathi.
 * Cloudflare calls fail closed until BankSaathi-owned resource IDs are
 * explicitly configured; no RiRi environment is used as a fallback.
 */
export function createBankSaathiDirector(providers?: AgentProviderGateway) {
  const scopedProviders: AgentProviderGateway | undefined = providers
    ? {
        execute(request) {
          if (request.operation.startsWith("cloudflare.")) {
            throw new Error("BankSaathi Cloudflare resources are not registered; refusing cross-project fallback.");
          }
          if (!GITHUB_READ_ONLY_OPERATIONS.has(request.operation)) {
            throw new Error("Operation is outside the BankSaathi read-only allowlist.");
          }
          if (request.input.method !== "GET") {
            throw new Error("BankSaathi provider access is read-only; only GET is permitted.");
          }
          return providers.execute({
            ...request,
            input: {
              ...request.input,
              method: "GET",
              projectId: BANKSAATHI_PROJECT_ID,
              repositoryFullName: BANKSAATHI_REPOSITORY,
            },
            maxCostMinor: 0,
            currency: "INR",
          });
        },
      }
    : undefined;

  const director = new MasterDirector(createDefaultAgentRegistry(), scopedProviders);

  return {
    async superviseTask(task: AgentTask, now: string, attempt = 1) {
      if (task.projectId !== BANKSAATHI_PROJECT_ID) {
        throw new Error("BankSaathi runtime accepts only projectId=bank-saathi.");
      }
      return director.superviseTask(task, now, attempt);
    },
  };
}
