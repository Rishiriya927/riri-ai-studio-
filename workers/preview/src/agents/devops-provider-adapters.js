const GITHUB_API = "https://api.github.com";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const REPOSITORY = "Rishiriya927/riri-ai-studio-";
const BRANCH = "riri-6.0-development";

function boundedText(value, max = 1800) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

async function requestJson(fetchImpl, url, headers, signal) {
  const response = await fetchImpl(url, { method: "GET", headers, signal });
  if (!response.ok) throw new Error("provider_http_error");
  const body = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("provider_invalid_response");
  if (body.success === false) throw new Error("provider_api_error");
  return body;
}

function requireArray(value) {
  if (!Array.isArray(value) || value.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
    throw new Error("provider_invalid_response");
  }
  return value;
}

function evidence(reference) {
  return [{ reference: boundedText(reference, 500) }];
}

function githubAdapter(env, fetchImpl) {
  const token = env.GITHUB_READ_TOKEN;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    Authorization: "Bearer " + token
  };
  return {
    async read_branch(input = {}) {
      const data = await requestJson(fetchImpl, GITHUB_API + "/repos/" + REPOSITORY + "/branches/" + BRANCH, headers, input.signal);
      if (typeof data.commit?.sha !== "string" || data.commit.sha.length < 7) throw new Error("provider_invalid_response");
      return { status: "completed", summary: "Development branch " + BRANCH + " is available at " + boundedText(data.commit.sha, 12) + ".", evidence: evidence("github:branch:" + BRANCH) };
    },
    async read_commit(input = {}) {
      const branchData = await requestJson(fetchImpl, GITHUB_API + "/repos/" + REPOSITORY + "/branches/" + BRANCH, headers, input.signal);
      const sha = branchData.commit?.sha;
      if (typeof sha !== "string" || !/^[a-f0-9]{40}$/i.test(sha)) throw new Error("provider_invalid_response");
      const commit = await requestJson(fetchImpl, GITHUB_API + "/repos/" + REPOSITORY + "/commits/" + sha, headers, input.signal);
      const message = boundedText(commit.commit?.message?.split("\\n")[0] || "Commit message unavailable.", 160);
      return { status: "completed", summary: "Latest development-branch commit " + sha.slice(0, 12) + ": " + message, evidence: evidence("github:commit:" + sha) };
    },
    async read_workflow_runs(input = {}) {
      const data = await requestJson(fetchImpl, GITHUB_API + "/repos/" + REPOSITORY + "/actions/runs?branch=" + BRANCH + "&per_page=10", headers, input.signal);
      const runs = requireArray(data.workflow_runs);
      const failed = runs.filter(run => run.conclusion === "failure").length;
      const active = runs.filter(run => ["queued", "in_progress", "waiting", "requested"].includes(run.status)).length;
      const latest = runs[0];
      const latestLabel = latest ? " Latest: " + boundedText(latest.name || "workflow", 80) + " (" + boundedText(latest.status || "unknown", 30) + "/" + boundedText(latest.conclusion || "pending", 30) + ")." : " No workflow runs found.";
      return { status: "completed", summary: "Checked " + runs.length + " recent workflow runs; " + failed + " failed, " + active + " active." + latestLabel, evidence: evidence("github:actions:" + BRANCH) };
    },
    async read_workflow_jobs(input = {}) {
      const id = Number(String(input.objective).match(/\\d+/)?.[0]);
      if (!Number.isSafeInteger(id) || id < 1) return { status: "failed", summary: "A valid workflow run ID is required.", evidence: [] };
      const data = await requestJson(fetchImpl, GITHUB_API + "/repos/" + REPOSITORY + "/actions/runs/" + id + "/jobs?per_page=50", headers, input.signal);
      const jobs = requireArray(data.jobs);
      return { status: "completed", summary: "Checked " + jobs.length + " jobs for workflow run " + id + ".", evidence: evidence("github:workflow:" + id + ":jobs") };
    },
    async read_job_logs(input = {}) {
      const id = Number(String(input.objective).match(/\\d+/)?.[0]);
      if (!Number.isSafeInteger(id) || id < 1) return { status: "failed", summary: "A valid job ID is required.", evidence: [] };
      const response = await fetchImpl(GITHUB_API + "/repos/" + REPOSITORY + "/actions/jobs/" + id + "/logs", { method: "GET", headers, signal: input.signal });
      if (!response.ok) throw new Error("provider_http_error");
      return { status: "completed", summary: "Retrieved workflow job logs for inspection; raw logs are not stored in the report.", evidence: evidence("github:job:" + id + ":logs") };
    }
  };
}

function cloudflareAdapter(env, fetchImpl) {
  const token = env.CLOUDFLARE_READ_TOKEN;
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const headers = { Authorization: "Bearer " + token, Accept: "application/json" };
  const accountPath = "/accounts/" + encodeURIComponent(account);
  return {
    async read_worker_metadata(input = {}) {
      const data = await requestJson(fetchImpl, CLOUDFLARE_API + accountPath + "/workers/scripts", headers, input.signal);
      const scripts = requireArray(data.result);
      const preview = scripts.some(item => item.id === "riri6-api-preview");
      return { status: "completed", summary: "Listed " + scripts.length + " Workers; RiRi preview Worker " + (preview ? "is present." : "was not found in the list."), evidence: evidence("cloudflare:workers:" + account) };
    },
    async read_d1_metadata(input = {}) {
      const data = await requestJson(fetchImpl, CLOUDFLARE_API + accountPath + "/d1/database?per_page=100", headers, input.signal);
      const databases = requireArray(data.result);
      const staging = databases.some(item => item.name === "riri6-staging-business-db");
      return { status: "completed", summary: "Listed " + databases.length + " D1 databases; RiRi staging database " + (staging ? "is present." : "was not found in the list."), evidence: evidence("cloudflare:d1:" + account) };
    },
    async read_deployment_status(input = {}) {
      const data = await requestJson(fetchImpl, CLOUDFLARE_API + accountPath + "/workers/scripts/riri6-api-preview/deployments", headers, input.signal);
      const deployments = requireArray(data.result?.deployments);
      return { status: "completed", summary: "Checked " + deployments.length + " preview Worker deployments.", evidence: evidence("cloudflare:worker:riri6-api-preview:deployments") };
    },
    async read_logs() {
      return { status: "unavailable", summary: "Cloudflare log retrieval requires a separately configured read-only observability endpoint.", evidence: [] };
    }
  };
}

export function createDevOpsProviderAdapters(env, fetchImpl = fetch) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation required");
  const githubReady = typeof env?.GITHUB_READ_TOKEN === "string" && env.GITHUB_READ_TOKEN.length > 10;
  const cloudflareReady = typeof env?.CLOUDFLARE_READ_TOKEN === "string" &&
    env.CLOUDFLARE_READ_TOKEN.length > 10 &&
    typeof env?.CLOUDFLARE_ACCOUNT_ID === "string" && /^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID);
  return {
    "github-ops": githubReady ? githubAdapter(env, fetchImpl) : {},
    "cloudflare-ops": cloudflareReady ? cloudflareAdapter(env, fetchImpl) : {}
  };
}
