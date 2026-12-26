import { createDevOpsCheckPlan, createChiefReport, getDevOpsConfigurationReadiness } from "./devops-team.js";
import { createDevOpsProviderAdapters } from "./devops-provider-adapters.js";
import { runDevOpsCheckPlan } from "./devops-agent-runner.js";

export async function runScheduledDevOpsCheck(env, {
  adapters = createDevOpsProviderAdapters(env),
  now = () => new Date(),
  log = value => console.log(value)
} = {}) {
  const configurationReadiness = getDevOpsConfigurationReadiness(env);
  if (!configurationReadiness.checks.readOnlyCheckEnablement) {
    return { ok: true, state: "disabled", reason: "read_only_check_enablement_required", configurationReadiness };
  }
  const planResult = createDevOpsCheckPlan({
    repository: "Rishiriya927/riri-ai-studio-",
    branch: "riri-6.0-development"
  });
  if (!planResult.ok) return { ok: false, error: "team_plan_unavailable" };

  const execution = await runDevOpsCheckPlan({ plan: planResult.plan, adapters, timeoutMs: 12_000 });
  if (!execution.ok) return execution;
  const group = agentId => execution.results.filter(item => item.agentId === agentId);
  const summarize = items => ({
    status: items.length > 0 && items.every(item => item.status === "completed") ? "completed" :
      items.some(item => item.status === "failed") ? "failed" : "partial",
    summary: items.map(item => item.action + ": " + item.summary).join(" | ").slice(0, 1800),
    evidence: items.flatMap(item => item.evidence).slice(0, 20)
  });
  const githubSummary = summarize(group("github-ops"));
  const cloudflareSummary = summarize(group("cloudflare-ops"));

  // A mocked or stale adapter result must never make the report look fully
  // healthy when the credentials needed for live provider checks are absent.
  if (!configurationReadiness.checks.githubReadToken && githubSummary.status === "completed") {
    githubSummary.status = "partial";
    githubSummary.summary = "Configuration incomplete (GitHub read token missing); " + githubSummary.summary;
  }
  if ((!configurationReadiness.checks.cloudflareReadToken || !configurationReadiness.checks.cloudflareAccountId) &&
      cloudflareSummary.status === "completed") {
    cloudflareSummary.status = "partial";
    cloudflareSummary.summary = "Configuration incomplete (Cloudflare read token or account ID missing); " + cloudflareSummary.summary;
  }

  const report = createChiefReport({
    repository: planResult.plan.repository,
    branch: planResult.plan.branch,
    generatedAt: now().toISOString(),
    github: githubSummary,
    cloudflare: cloudflareSummary
  });
  if (!report.ok) return { ok: false, error: "chief_report_invalid" };

  const safeReport = report.report;
  log(JSON.stringify({
    event: "riri_devops_scheduled_check",
    teamVersion: safeReport.version,
    branch: safeReport.branch,
    status: safeReport.status,
    generatedAt: safeReport.generatedAt,
    githubStatus: safeReport.agents.github.status,
    cloudflareStatus: safeReport.agents.cloudflare.status,
    evidenceCount: safeReport.agents.github.evidence.length + safeReport.agents.cloudflare.evidence.length
  }));
  return { ok: true, state: "completed", report: safeReport, configurationReadiness };
}
