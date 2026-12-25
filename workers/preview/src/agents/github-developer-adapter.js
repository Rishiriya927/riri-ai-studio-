const API = "https://api.github.com";
const REPOSITORY = "Rishiriya927/riri-ai-studio-";
const BRANCH = "riri-6.0-development";
const MAX_FILES = 10;
const MAX_FILE_BYTES = 24 * 1024;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]{1,240}$/;

function safeSummary(value, max = 400) {
  return typeof value === "string" ? value.replace(/[\r\n\t]+/g, " ").slice(0, max) : "";
}

function decodeBase64(value) {
  if (typeof value !== "string") throw new Error("github_invalid_content");
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function fileReference(path) {
  return "github:file:" + path.replace(/[^A-Za-z0-9_.:-]/g, "-").slice(0, 100);
}

async function getJson(fetchImpl, url, headers, signal) {
  const response = await fetchImpl(url, { method: "GET", headers, signal });
  if (!response.ok) throw new Error("github_http_error");
  const value = await response.json();
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("github_invalid_response");
  return value;
}

// Read-only adapter: fixed repository + development branch; never writes, merges or deploys.
export function createGitHubDeveloperAdapter(env, fetchImpl = fetch) {
  const token = env?.GITHUB_READ_TOKEN;
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation required");
  if (typeof token !== "string" || token.length < 10) return null;

  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    Authorization: "Bearer " + token
  };

  return async function inspectRepository(task) {
    const projectId = task?.context?.projectId;
    if (projectId !== "riri-6") {
      return {
        status: "blocked",
        summary: "GitHub Developer Agent is restricted to the RiRi 6.0 project workspace.",
        evidence: [],
        blockedReason: "project_scope_mismatch"
      };
    }
    const input = task?.input;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { status: "failed", summary: "Repository inspection input is invalid.", evidence: [], blockedReason: "invalid_input" };
    }
    const requested = input.files ?? [];
    if (!Array.isArray(requested) || requested.length > MAX_FILES ||
        requested.some(path => typeof path !== "string" || !SAFE_PATH.test(path))) {
      return { status: "failed", summary: "Requested file paths are invalid or exceed the read limit.", evidence: [], blockedReason: "invalid_file_scope" };
    }

    const branchUrl = API + "/repos/" + REPOSITORY + "/branches/" + BRANCH;
    const branchData = await getJson(fetchImpl, branchUrl, headers, task.signal);
    const sha = branchData.commit?.sha;
    if (typeof sha !== "string" || !/^[a-f0-9]{40}$/i.test(sha)) throw new Error("github_invalid_branch");
    const evidence = [{
      kind: "source",
      reference: "github:branch:" + BRANCH
    }];
    const findings = [];

    for (const path of [...new Set(requested)]) {
      const url = API + "/repos/" + REPOSITORY + "/contents/" +
        path.split("/").map(encodeURIComponent).join("/") +
        "?ref=" + encodeURIComponent(BRANCH);
      const file = await getJson(fetchImpl, url, headers, task.signal);
      if (file.type !== "file" || typeof file.content !== "string" || file.size > MAX_FILE_BYTES) {
        throw new Error("github_file_not_readable");
      }
      const content = decodeBase64(file.content);
      if (new TextEncoder().encode(content).byteLength > MAX_FILE_BYTES) throw new Error("github_file_too_large");
      findings.push(path + " (" + content.split("\n").length + " lines, " + content.length + " characters)");
      evidence.push({ kind: "source", reference: fileReference(path) });
    }

    return {
      status: "completed",
      summary: "Read " + requested.length + " requested file(s) from " + REPOSITORY +
        "@" + sha.slice(0, 12) + (findings.length ? ": " + findings.join("; ") : ". Branch metadata verified; no file paths requested."),
      evidence
    };
  };
}
