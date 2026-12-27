const REPOSITORY = "Rishiriya927/riri-ai-studio-";
const BRANCH = "riri-6.0-development";
const MAX_BODY = 16 * 1024;
const MAX_PATCH = 12 * 1024;
const MAX_FILES = 8;
const SHA = /^[a-f0-9]{40}$/i;
const ALLOWED_FILE = /^workers\/preview\/src\/(?!auth\/|agents\/)[A-Za-z0-9_./-]+\.(?:js|mjs|ts|tsx|jsx|css|html)$/i;

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function validPath(path) {
  return typeof path === "string" && path.length <= 220 && ALLOWED_FILE.test(path) &&
    !path.split("/").some(part => !part || part === "." || part === "..");
}
async function readJson(request, limit) {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > limit) throw new Error("body_too_large");
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_json");
  return value;
}
async function github(env, path, init = {}) {
  const response = await fetch("https://api.github.com" + path, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + env.GITHUB_TOKEN,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(init.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("github_api_" + response.status);
    error.status = response.status;
    throw error;
  }
  return body;
}
async function currentHead(env) {
  const ref = await github(env, "/repos/" + REPOSITORY + "/git/ref/heads/" + BRANCH);
  const sha = ref?.object?.sha;
  if (typeof sha !== "string" || !SHA.test(sha)) throw new Error("invalid_github_head");
  return sha;
}
function parsePatch(patch, declaredFiles) {
  if (typeof patch !== "string" || !patch.trim() ||
      new TextEncoder().encode(patch).byteLength > MAX_PATCH ||
      !Array.isArray(declaredFiles) || declaredFiles.length < 1 || declaredFiles.length > MAX_FILES ||
      !declaredFiles.every(validPath) || new Set(declaredFiles).size !== declaredFiles.length) {
    throw new Error("patch_scope_invalid");
  }
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  const files = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith("diff --git ")) { if (lines[i] === "") { i++; continue; } throw new Error("patch_header_invalid"); }
    const header = lines[i++];
    const match = /^diff --git a\/(.+) b\/(.+)$/.exec(header);
    if (!match || match[1] !== match[2] || !validPath(match[1])) throw new Error("patch_path_invalid");
    const path = match[1];
    if (lines[i++] !== "index " + (lines[i-1] || "").slice(6)) { /* index metadata is validated below by header sequence */ }
    // Accept only ordinary modifications; additions, deletions, renames and mode changes are denied.
    let oldMarker = false, newMarker = false;
    while (i < lines.length && !lines[i].startsWith("@@ ")) {
      if (lines[i] === "--- a/" + path) oldMarker = true;
      else if (lines[i] === "+++ b/" + path) newMarker = true;
      else if (lines[i] !== "" && !/^index [a-f0-9]+\.\.[a-f0-9]+ 100644$/.test(lines[i])) throw new Error("patch_metadata_invalid");
      i++;
    }
    if (!oldMarker || !newMarker || i >= lines.length) throw new Error("patch_file_markers_invalid");
    const hunks = [];
    while (i < lines.length && lines[i].startsWith("@@ ")) {
      const hunkHeader = lines[i++];
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/.exec(hunkHeader);
      if (!hunk) throw new Error("patch_hunk_invalid");
      const oldStart = Number(hunk[1]), oldCount = hunk[2] === undefined ? 1 : Number(hunk[2]);
      const newStart = Number(hunk[3]), newCount = hunk[4] === undefined ? 1 : Number(hunk[4]);
      const operations = [];
      let oldSeen = 0, newSeen = 0;
      while (i < lines.length && !lines[i].startsWith("@@ ") && !lines[i].startsWith("diff --git ")) {
        const line = lines[i++];
        if (line.startsWith("\\ No newline")) continue;
        const prefix = line[0];
        if (prefix === " ") { operations.push({ type: "context", value: line.slice(1) }); oldSeen++; newSeen++; }
        else if (prefix === "-") { operations.push({ type: "remove", value: line.slice(1) }); oldSeen++; }
        else if (prefix === "+") { operations.push({ type: "add", value: line.slice(1) }); newSeen++; }
        else if (line === "") break;
        else throw new Error("patch_line_invalid");
      }
      if (oldSeen !== oldCount || newSeen !== newCount) throw new Error("patch_hunk_count_mismatch");
      hunks.push({ oldStart, newStart, operations });
    }
    if (!hunks.length) throw new Error("patch_hunks_missing");
    files.push({ path, hunks });
  }
  const actual = files.map(file => file.path).sort();
  const expected = [...declaredFiles].sort();
  if (new Set(actual).size !== actual.length || JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("patch_file_set_mismatch");
  }
  return files;
}
function applyHunks(original, hunks) {
  const hasFinalNewline = original.endsWith("\n");
  const source = original.replace(/\r\n/g, "\n").split("\n");
  if (hasFinalNewline) source.pop();
  const output = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const start = hunk.oldStart === 0 ? 0 : hunk.oldStart - 1;
    if (start < cursor || start > source.length) throw new Error("patch_hunk_position_invalid");
    output.push(...source.slice(cursor, start));
    cursor = start;
    for (const operation of hunk.operations) {
      if (operation.type === "context" || operation.type === "remove") {
        if (source[cursor] !== operation.value) throw new Error("patch_context_mismatch");
        if (operation.type === "context") output.push(source[cursor]);
        cursor++;
      } else output.push(operation.value);
    }
  }
  output.push(...source.slice(cursor));
  return output.join("\n") + (hasFinalNewline ? "\n" : "");
}
async function applyApprovedPatch(env, payload) {
  if (payload.repository !== REPOSITORY || payload.branch !== BRANCH ||
      !SHA.test(payload.expectedHeadSha || "") ||
      !Array.isArray(payload.filesChanged) || !Array.isArray(payload.filesChanged) ||
      typeof payload.patch !== "string") throw new Error("patch_request_invalid");
  const head = await currentHead(env);
  if (head !== payload.expectedHeadSha) throw new Error("patch_head_mismatch");
  const files = parsePatch(payload.patch, payload.filesChanged);
  const blobs = [];
  for (const file of files) {
    const content = await github(env, "/repos/" + REPOSITORY + "/contents/" + file.path.split("/").map(encodeURIComponent).join("/") + "?ref=" + BRANCH);
    if (content?.type !== "file" || typeof content.content !== "string" || content.encoding !== "base64") throw new Error("github_file_unavailable");
    const decoded = atob(content.content.replace(/\n/g, ""));
    const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
    const original = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const updated = applyHunks(original, file.hunks);
    const blob = await github(env, "/repos/" + REPOSITORY + "/git/blobs", {
      method: "POST", body: JSON.stringify({ content: updated, encoding: "utf-8" })
    });
    if (!SHA.test(blob?.sha || "")) throw new Error("github_blob_create_failed");
    blobs.push({ path: file.path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const tree = await github(env, "/repos/" + REPOSITORY + "/git/trees", {
    method: "POST", body: JSON.stringify({ base_tree: (await github(env, "/repos/" + REPOSITORY + "/git/commits/" + head)).tree.sha, tree: blobs })
  });
  const commit = await github(env, "/repos/" + REPOSITORY + "/git/commits", {
    method: "POST", body: JSON.stringify({
      message: "feat(agent): apply owner-approved patch",
      tree: tree.sha, parents: [head]
    })
  });
  if (!SHA.test(commit?.sha || "")) throw new Error("github_commit_create_failed");
  // force:false plus the expected parent makes a concurrent branch advance non-fast-forward and rejects the ref update.
  await github(env, "/repos/" + REPOSITORY + "/git/refs/heads/" + BRANCH, {
    method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false })
  });
  return commit.sha;
}

export default {
  async fetch(request, env) {
    if (!env?.GITHUB_TOKEN) return response({ ok: false, error: "provider_not_configured" }, 503);
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/head") {
      if (url.searchParams.get("repository") !== REPOSITORY || url.searchParams.get("branch") !== BRANCH ||
          [...url.searchParams.keys()].some(key => !["repository", "branch"].includes(key))) {
        return response({ ok: false, error: "scope_not_allowed" }, 403);
      }
      try { return response({ ok: true, headSha: await currentHead(env) }); }
      catch { return response({ ok: false, error: "github_head_unavailable" }, 503); }
    }
    if (request.method === "POST" && url.pathname === "/apply") {
      let payload;
      try { payload = await readJson(request, MAX_BODY); }
      catch { return response({ ok: false, error: "invalid_patch_request" }, 400); }
      try {
        const commitSha = await applyApprovedPatch(env, payload);
        return response({ ok: true, commitSha });
      } catch (error) {
        const status = error?.message === "patch_head_mismatch" ? 409 :
          error?.message?.startsWith("patch_") ? 400 : 502;
        return response({ ok: false, error: status === 409 ? "patch_head_mismatch" :
          status === 400 ? error.message : "github_patch_provider_failed" }, status);
      }
    }
    return response({ ok: false, error: "not_found" }, 404);
  }
};
