import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const moduleCache = new Map();

async function loadTypeScriptModule(filePath) {
  const absolutePath = resolve(filePath);
  if (moduleCache.has(absolutePath)) return moduleCache.get(absolutePath);
  const source = readFileSync(absolutePath, "utf8");
  let compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
  }).outputText;
  const imports = [...compiled.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)];
  for (const match of imports) {
    const specifier = match[1];
    let dependencyPath = resolve(dirname(absolutePath), specifier);
    if (!/\.[cm]?js$|\.ts$/.test(dependencyPath)) dependencyPath += ".ts";
    const dependencyUrl = await loadTypeScriptModule(dependencyPath);
    compiled = compiled.replaceAll('"' + specifier + '"', '"' + dependencyUrl + '"')
      .replaceAll("'" + specifier + "'", "'" + dependencyUrl + "'");
  }
  const moduleUrl = "data:text/javascript;base64," + Buffer.from(compiled).toString("base64");
  moduleCache.set(absolutePath, moduleUrl);
  return moduleUrl;
}

const sourcePath = fileURLToPath(new URL("../apps/api-worker/src/index.ts", import.meta.url));
const workerUrl = await loadTypeScriptModule(sourcePath);
const { default: worker } = await import(workerUrl);
const fingerprintModuleUrl = await loadTypeScriptModule(resolve(dirname(sourcePath), "../../../packages/approval-policy/src/request-fingerprint.ts"));
const { createApprovalRequestFingerprint } = await import(fingerprintModuleUrl);

class MemoryD1 {
  projects = [];
  tasks = [];
  approvals = [];
  speechApprovalConsumptions = [];
  clients = [];
  channels = [];
  auditLogs = [];
  lastChanges = 0;
  failAuditWrites = false;
  storyProjects = [];
  storyCharacters = [];
  storyScenes = [];
  mediaAssets = [];
  movieTimelines = [];
  movieTimelineTracks = [];
  audioVoiceSelections = [];
  ownerSessions = [{ id: "test-session", owner_id: "test-owner", token_digest: "a0fab1377f49a759b57f63318262ebe89fabfc990e8e93ceac2984561482b9d4", created_at: 1, expires_at: 4102444800000, revoked_at: null, mfa_verified: 1 }];
  ownerPermissionGrants = ["owner:read","owner:write","approval:decide","audit:read","media:read","media:write","clients:read","clients:write","channels:read","channels:write","tasks:read","tasks:submit","provider:use"].map(permission => ({owner_id:"test-owner",permission,granted:1,granted_by:"test-owner",created_at:1,updated_at:1}));
  ownerAuthAttemptLimits = [];
  ownerBootstrapState = [];
  ownerCredentials = [];

  prepare(sql) {
    const db = this;
    let values = [];
    const statement = {
      bind(...args) { values = args; return statement; },
      async first() {
        if (sql.includes("INSERT INTO owner_auth_attempt_limits")) {
          const now = Date.now();
          const row = db.ownerAuthAttemptLimits.find(item => item.source_key_hash === values[0]);
          if (!row) {
            db.ownerAuthAttemptLimits.push({source_key_hash:values[0],window_started_at:now,attempts:1,updated_at:now});
            return {attempts:1,window_started_at:now};
          }
          row.attempts += 1; row.updated_at = now;
          return {attempts:row.attempts,window_started_at:row.window_started_at};
        }
        if (sql.includes("FROM owner_sessions WHERE token_digest = ?")) return db.ownerSessions.find(row => row.token_digest === values[0]) ?? null;
        if (sql.includes("COUNT(*) AS total FROM projects")) return { total: db.projects.length };
        if (sql.includes("COUNT(*) AS total FROM agent_tasks")) return { total: db.tasks.length };
        if (sql.includes("COUNT(*) AS total FROM approvals")) return { total: db.approvals.filter(x => x.status === "pending").length };
        if (sql.includes("SELECT id FROM audio_voice_selections WHERE project_id=? AND language=?")) { const row=db.audioVoiceSelections.find(x=>x.project_id===values[0]&&x.language===values[1]); return row ? {id:row.id} : null; }
        if (sql.includes("SELECT provider, provider_voice_id FROM audio_voice_selections")) { const row=db.audioVoiceSelections.find(x=>x.project_id===values[0]&&x.language===values[1]); return row ? {provider:row.provider,provider_voice_id:row.provider_voice_id} : null; }
        if (sql.includes("SELECT voice_gender, age_category, voice_label, provider, provider_voice_id FROM audio_voice_selections")) { const row=db.audioVoiceSelections.find(x=>x.project_id===values[0]&&x.language===values[1]); return row ? {voice_gender:row.voice_gender,age_category:row.age_category,voice_label:row.voice_label,provider:row.provider,provider_voice_id:row.provider_voice_id} : null; }
        if (sql.includes("SELECT id FROM media_assets WHERE id=? AND project_id=?")) return db.mediaAssets.some(x=>x.id===values[0]&&x.project_id===values[1]) ? {id:values[0]} : null;
        if (sql.includes("SELECT id, object_key, media_type, mime_type, size_bytes, visibility FROM media_assets WHERE id=?")) return db.mediaAssets.find(x=>x.id===values[0]) ?? null;
        if (sql.includes("SELECT project_id FROM movie_timelines WHERE id=?")) { const row=db.movieTimelines.find(x=>x.id===values[0]); return row ? {project_id:row.project_id} : null; }
        if (sql.includes("SELECT id,project_id,duration_ms FROM movie_timelines")) { const row=db.movieTimelines.find(x=>x.id===values[0]&&x.project_id===values[1]); return row ?? null; }
        if (sql.includes("SELECT id FROM projects WHERE id")) return db.projects.some(x => x.id === values[0]) ? { id: values[0] } : null;
        if (sql.includes("SELECT id FROM story_projects WHERE project_id")) { const row=db.storyProjects.find(x=>x.project_id===values[0]); return row ? {id:row.id} : null; }
        if (sql.includes("SELECT project_id FROM story_projects WHERE id")) { const row=db.storyProjects.find(x=>x.id===values[0]); return row ? {project_id:row.project_id} : null; }
        if (sql.includes("SELECT id,project_id,title,logline,language,target_audience FROM story_projects")) return db.storyProjects.find(x=>x.project_id===values[0]) ?? null;
        if (sql.includes("SELECT id FROM agent_tasks WHERE id")) return db.tasks.some(x => x.id === values[0]) ? { id: values[0] } : null;
        if (sql.includes("SELECT id, action_kind, status, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency, consumed_at, executed_by, decided_by, details FROM approvals WHERE id=?")) return db.approvals.find(row=>row.id===values[0]) ?? null;
        if (sql.includes("SELECT id, status FROM approvals WHERE id")) {
          const row = db.approvals.find(x => x.id === values[0]);
          return row ? { id: row.id, status: row.status } : null;
        }
        return null;
      },
      async all() {
        if (sql.includes("FROM owner_permission_grants")) return { success:true, results:db.ownerPermissionGrants.filter(row=>row.owner_id===values[0]&&row.granted===1) };
        if (sql.includes("FROM projects ORDER BY")) return { results: [...db.projects] };
        if (sql.includes("FROM audio_voice_selections")) return {success:true,results:db.audioVoiceSelections.filter(x=>x.project_id===values[0]).sort((a,b)=>a.language.localeCompare(b.language))};
        if (sql.includes("FROM movie_timeline_tracks")) return {success:true,results:db.movieTimelineTracks.filter(x=>x.timeline_id===values[0]).sort((a,b)=>a.start_ms-b.start_ms)};
        if (sql.includes("FROM story_characters")) return { success:true, results:db.storyCharacters.filter(x=>x.story_project_id===values[0]) };
        if (sql.includes("FROM story_scenes")) return { success:true, results:db.storyScenes.filter(x=>x.story_project_id===values[0]).sort((a,b)=>a.sequence-b.sequence) };
        if (sql.includes("FROM agent_tasks ORDER BY")) return { results: [...db.tasks] };
        if (sql.includes("FROM approvals ORDER BY")) return { results: [...db.approvals] };
        if (sql.includes("FROM clients ORDER BY")) return { results: [...db.clients] };
        if (sql.includes("FROM clients ORDER BY")) return { results: [...db.clients] };
        if (sql.includes("FROM channels ORDER BY")) return { results: [...db.channels] };
        if (sql.includes("FROM audit_logs ORDER BY")) return { results: [...db.auditLogs] };
        return { results: [] };
      },
      async run() {
        if (sql.includes("INSERT INTO owner_bootstrap_state")) {
          const exists = db.ownerBootstrapState.length > 0 || db.ownerCredentials.length > 0;
          if (!exists) db.ownerBootstrapState.push({singleton_id:1,owner_id:values[0],attempt_id:values[1],completed_at:values[2]});
          return {meta:{changes:exists?0:1}};
        } else if (sql.includes("INSERT INTO owner_credentials")) {
          const claim = db.ownerBootstrapState.find(row=>row.singleton_id===1&&row.attempt_id===values[4]);
          const exists = db.ownerCredentials.some(row=>row.owner_id===values[0]);
          if (claim && !exists) db.ownerCredentials.push({owner_id:values[0],credential_hash:values[1],enabled:1,created_at:values[2],updated_at:values[3]});
          return {meta:{changes:claim&&!exists?1:0}};
        } else if (sql.includes("INSERT INTO owner_permission_grants")) {
          const claim = db.ownerBootstrapState.find(row=>row.singleton_id===1&&row.attempt_id===values[5]);
          const credential = db.ownerCredentials.find(row=>row.owner_id===values[6]&&row.enabled===1);
          const exists = db.ownerPermissionGrants.some(row=>row.owner_id===values[0]&&row.permission===values[1]);
          if (claim && credential && !exists) db.ownerPermissionGrants.push({owner_id:values[0],permission:values[1],granted:1,granted_by:values[2],created_at:values[3],updated_at:values[4]});
          return {meta:{changes:claim&&credential&&!exists?1:0}};
        } else if (sql.includes("INSERT INTO audit_logs") && sql.includes("'owner.bootstrap.completed'")) {
          const claim = db.ownerBootstrapState.find(row=>row.singleton_id===1&&row.attempt_id===values[5]);
          const credential = db.ownerCredentials.find(row=>row.owner_id===values[6]&&row.enabled===1);
          if (claim && credential) db.auditLogs.push({id:values[0],actor_id:values[1],action:"owner.bootstrap.completed",target_type:"owner",target_id:values[2],detail_json:values[3],created_at:values[4]});
          return {meta:{changes:claim&&credential?1:0}};
        } else if (sql.includes("INSERT INTO projects")) {
          db.projects.push({ id: values[0], name: values[1], description: values[2], status: "planning" });
        } else if (sql.includes("INSERT INTO agent_tasks")) {
          db.tasks.push({ id: values[0], project_id: values[1], agent_id: values[2], objective: values[3], status: "queued" });
        } else if (sql.includes("INSERT INTO clients")) {
          db.clients.push({ id: values[0], name: values[1], email: values[2], company: values[3], source: values[4], status: "lead" });
        } else if (sql.includes("INSERT INTO channels")) {
          db.channels.push({ id: values[0], platform: values[1], display_name: values[2], external_account_id: values[3], status: "disconnected" });
        } else if (sql.includes("INSERT INTO approvals")) {
          db.approvals.push({ id: values[0], action_type: values[1], title: values[2], details: values[3], task_id: values[4], action_kind: values[5], reason: values[6], requested_at: values[7], target_id: values[8], request_fingerprint: values[9], expires_at: values[10], budget_limit_minor: values[11], budget_currency: values[12], status: "pending" });
          db.lastChanges = 1;
        } else if (sql.includes("SET consumed_at = ?1")) {
          const row=db.approvals.find(x=>x.id===values[2]&&x.status==="approved"&&x.action_kind===values[3]&&x.target_id===values[4]&&x.request_fingerprint===values[5]&&x.expires_at>values[6]&&x.consumed_at==null&&((values[7]===null&&values[8]===null)||(values[7]!==null&&values[8]!==null&&x.budget_limit_minor!==null&&x.budget_currency===values[8]&&values[7]<=x.budget_limit_minor)));
          if(row){row.consumed_at=values[0];row.executed_by=values[1];}
          db.lastChanges=row?1:0;
          return {meta:{changes:row?1:0}};
        } else if (sql.includes("UPDATE approvals SET status")) {
          const row = db.approvals.find(x => x.id === values[2] && x.status === "pending" && x.expires_at > values[3]);
          if (row) { row.status = values[0]; row.decided_by = values[1]; row.decided_at = new Date().toISOString(); }
          db.lastChanges = row ? 1 : 0;
          return { meta: { changes: row ? 1 : 0 } };
        } else if (sql.includes("INSERT OR IGNORE INTO speech_approval_consumptions")) {
          const exists=db.speechApprovalConsumptions.some(x=>x.request_id===values[0]);
          if(!exists) db.speechApprovalConsumptions.push({request_id:values[0],request_fingerprint:values[1],approved_by:values[2],approved_at:values[3],expires_at:values[4],max_cost_minor:values[5],currency:values[6],consumed_at:values[7]});
          return {success:true,meta:{changes:exists?0:1}};
        } else if (sql.includes("INSERT INTO media_assets")) {
          db.mediaAssets.push({id:values[0],project_id:values[1],object_key:values[2],media_type:"audio",mime_type:"audio/mpeg",size_bytes:values[3],checksum_sha256:values[4],visibility:"private",metadata_json:values[5]});
        } else if (sql.includes("INSERT INTO audio_voice_selections")) {
          const row={id:values[0],project_id:values[1],language:values[2],voice_gender:values[3],age_category:values[4],voice_label:values[5],provider:values[6],provider_voice_id:values[7]}; const old=db.audioVoiceSelections.find(x=>x.project_id===row.project_id&&x.language===row.language); if(old) Object.assign(old,row); else db.audioVoiceSelections.push(row);
        } else if (sql.includes("INSERT INTO movie_timelines")) {
          const row={id:values[0],project_id:values[1],duration_ms:values[2]}; const old=db.movieTimelines.find(x=>x.id===row.id); if(old) Object.assign(old,row); else db.movieTimelines.push(row);
        } else if (sql.includes("DELETE FROM movie_timeline_tracks")) {
          db.movieTimelineTracks=db.movieTimelineTracks.filter(x=>x.timeline_id!==values[0]);
        } else if (sql.includes("INSERT INTO movie_timeline_tracks")) {
          db.movieTimelineTracks.push({id:values[0],timeline_id:values[1],kind:values[2],language:values[3],asset_id:values[4],start_ms:values[5],duration_ms:values[6],gain_millidb:values[7],muted:values[8]});
        } else if (sql.includes("INSERT INTO story_projects")) {
          const row={id:values[0],project_id:values[1],title:values[2],logline:values[3],language:values[4],target_audience:values[5]};
          const existing=db.storyProjects.find(x=>x.id===row.id); if(existing) Object.assign(existing,row); else db.storyProjects.push(row);
        } else if (sql.includes("DELETE FROM story_characters")) {
          db.storyCharacters=db.storyCharacters.filter(x=>x.story_project_id!==values[0]);
        } else if (sql.includes("DELETE FROM story_scenes")) {
          db.storyScenes=db.storyScenes.filter(x=>x.story_project_id!==values[0]);
        } else if (sql.includes("INSERT INTO story_characters")) {
          db.storyCharacters.push({id:values[0],story_project_id:values[1],name:values[2],species:values[3],role:values[4],profile_json:values[5]});
        } else if (sql.includes("INSERT INTO story_scenes")) {
          db.storyScenes.push({id:values[0],story_project_id:values[1],sequence:values[2],scene_json:values[3]});
        } else if (sql.includes("INSERT INTO audit_logs") && sql.includes("'approval.execution_authorized'")) {
          if (db.failAuditWrites) throw new Error("audit unavailable");
          if (sql.includes("WHERE changes() = 1") && db.lastChanges !== 1) {
            db.lastChanges = 0;
            return { meta: { changes: 0 } };
          }
          db.auditLogs.push({ id: values[0], actor_id: values[1], action: "approval.execution_authorized", target_type: "approval", target_id: values[2], detail_json: values[3] ?? null });
          db.lastChanges = 1;
        } else if (sql.includes("INSERT INTO audit_logs")) {
          if (db.failAuditWrites) throw new Error("audit unavailable");
          if (sql.includes("WHERE changes() = 1") && db.lastChanges !== 1) {
            db.lastChanges = 0;
            return { meta: { changes: 0 } };
          }
          db.auditLogs.push({ id: values[0], actor_id: values[1], action: values[2], target_type: values[3], target_id: values[4], detail_json: values[5] ?? null });
          db.lastChanges = 1;
        }
        return { meta: { changes: 1 } };
      }
    };
    return statement;
  }
  async batch(statements) {
    const approvalsBefore = JSON.parse(JSON.stringify(this.approvals));
    const auditBefore = JSON.parse(JSON.stringify(this.auditLogs));
    const bootstrapBefore = JSON.parse(JSON.stringify(this.ownerBootstrapState));
    const credentialsBefore = JSON.parse(JSON.stringify(this.ownerCredentials));
    const grantsBefore = JSON.parse(JSON.stringify(this.ownerPermissionGrants));
    const changesBefore = this.lastChanges;
    const results=[];
    try {
      for (const statement of statements) results.push({ success:true, ...(await statement.run()) });
      return results;
    } catch (error) {
      // Model D1 batch rollback for the integration tests.
      this.approvals = approvalsBefore;
      this.auditLogs = auditBefore;
      this.ownerBootstrapState = bootstrapBefore;
      this.ownerCredentials = credentialsBefore;
      this.ownerPermissionGrants = grantsBefore;
      this.lastChanges = changesBefore;
      throw error;
    }
  }
}

function setup() {
  const db = new MemoryD1();
  const mediaObjects = new Map();
  const env = {
    RIRI_DB: db,
    RIRI_MEDIA: { async put(key, body, options) { mediaObjects.set(key, { body, options }); }, async get(key) { const item=mediaObjects.get(key); return item ? { body: new Response(item.body).body } : null; }, async delete(key) { mediaObjects.delete(key); } },
    ENVIRONMENT: "test",
    ALLOWED_ORIGIN: "https://hq.example.test"
  };
  const call = (path, options = {}) => worker.fetch(new Request("https://api.example.test" + path, options), env);
  const auth = { origin: "https://hq.example.test", cookie: "__Host-riri_owner_session=" + "b".repeat(64) + "; __Host-riri_csrf=" + "c".repeat(64), "x-csrf-token": "c".repeat(64) };
  return { db, mediaObjects, env, call, auth };
}

test("health route is public and reports environment", async () => {
  const { call } = setup();
  const response = await call("/health");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).environment, "test");
});

test("agent registry endpoint lists available agents without claiming live execution", async () => {
  const { call, auth } = setup();
  const response = await call("/api/agents", { headers: auth });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.agents.some(agent => agent.id === "project-planner"), true);
  assert.equal(data.agents[0].execution, "not_connected");
});

test("API rejects missing sessions and legacy bearer tokens", async () => {
  const { call } = setup();
  assert.equal((await call("/api/projects")).status, 401);
  assert.equal((await call("/api/projects", { headers: { authorization: "Bearer test-owner-token" } })).status, 401);
});

test("CORS preflight allows configured origin without requiring auth", async () => {
  const { call } = setup();
  const response = await call("/api/projects", {
    method: "OPTIONS",
    headers: {
      origin: "https://hq.example.test",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type"
    }
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://hq.example.test");
  assert.match(response.headers.get("access-control-allow-methods") ?? "", /POST/);
});

test("CORS preflight rejects an unapproved origin", async () => {
  const { call } = setup();
  const response = await call("/api/projects", {
    method: "OPTIONS",
    headers: { origin: "https://untrusted.example", "access-control-request-method": "POST" }
  });
  assert.equal(response.status, 403);
});

test("API blocks unapproved browser origins and allows configured origin", async () => {
  const { call, auth } = setup();
  const blocked = await call("/api/projects", { headers: { ...auth, origin: "https://evil.example" } });
  assert.equal(blocked.status, 403);
  const allowed = await call("/api/projects", { headers: { ...auth, origin: "https://hq.example.test" } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://hq.example.test");
});

test("cookie session requests require CSRF and never fall back to bearer token", async () => {
  const { call, auth } = setup();
  const response = await call("/api/projects", {
    method: "POST",
    headers: {
      ...auth,
      origin: "https://hq.example.test",
      cookie: "__Host-riri_owner_session=" + "a".repeat(64),
      "content-type": "application/json"
    },
    body: JSON.stringify({ name: "CSRF must block this" })
  });
  assert.equal(response.status, 401);
});

test("JSON API endpoints reject missing or non-JSON content types", async () => {
  const { call, auth, db } = setup();
  const missing = await call("/api/projects", { method: "POST", headers: auth, body: JSON.stringify({ name: "No content type" }) });
  const wrong = await call("/api/projects", { method: "POST", headers: { ...auth, "content-type": "text/plain" }, body: JSON.stringify({ name: "Wrong content type" }) });
  assert.equal(missing.status, 415);
  assert.equal(wrong.status, 415);
  assert.equal(db.projects.length, 0);
});

test("JSON API rejects invalid and oversized declared Content-Length", async () => {
  const { call, auth, db } = setup();
  const invalid = await call("/api/projects", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", "content-length": "not-a-number" },
    body: JSON.stringify({ name: "Invalid length" })
  });
  const oversized = await call("/api/projects", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", "content-length": String(70 * 1024) },
    body: JSON.stringify({ name: "Oversized declared length" })
  });
  assert.equal(invalid.status, 400);
  assert.equal(oversized.status, 400);
  assert.equal(db.projects.length, 0);
});

test("CRM client API validates, persists and audits client records", async () => {
  const { call, auth, db } = setup();
  const invalid = await call("/api/clients", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: "Client", email: "bad" }) });
  assert.equal(invalid.status, 400);
  const created = await call("/api/clients", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: "Udaan Media", email: "hello@example.com", company: "Udaan", source: "referral" }) });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).client.status, "lead");
  assert.equal((await (await call("/api/clients", { headers: auth })).json()).clients.length, 1);
  assert.equal(db.auditLogs.some(row => row.action === "client.created"), true);
});

test("social channel API validates platform and defaults new channels to disconnected", async () => {
  const { call, auth, db } = setup();
  const invalid = await call("/api/channels", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ platform: "unknown", displayName: "Channel" }) });
  assert.equal(invalid.status, 400);
  const created = await call("/api/channels", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ platform: "youtube", displayName: "Udaan Channel" }) });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).channel.status, "disconnected");
  assert.equal((await (await call("/api/channels", { headers: auth })).json()).channels.length, 1);
  assert.equal(db.auditLogs.some(row => row.action === "channel.created"), true);
});

test("project creation is persisted and appears in list and summary", async () => {
  const { call, auth } = setup();
  const created = await call("/api/projects", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ name: "Baxter Adventure Series", description: "Pilot project" })
  });
  assert.equal(created.status, 201);
  const project = (await created.json()).project;
  assert.equal(project.name, "Baxter Adventure Series");
  assert.equal((await (await call("/api/projects", { headers: auth })).json()).projects.length, 1);
  assert.equal((await (await call("/api/owner/summary", { headers: auth })).json()).projects, 1);
});

test("approval request rolls back when its audit record cannot be written", async () => {
  const { call, auth, db } = setup();
  db.failAuditWrites = true;
  const response = await call("/api/approvals", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ actionKind: "publish", reason: "Atomic request audit test", targetId: "channel-create-rollback" })
  });
  assert.equal(response.status, 500);
  assert.equal(db.approvals.length, 0);
  assert.equal(db.auditLogs.length, 0);
});

test("approval API persists the canonical versioned fingerprint from validated scope", async () => {
  const { call, auth, db } = setup();
  const reason = "Fingerprint integration check";
  const response = await call("/api/approvals", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ actionKind: "publish", reason, targetId: "channel-fingerprint" })
  });
  assert.equal(response.status, 201);
  const approval = (await response.json()).approval;
  const expected = await createApprovalRequestFingerprint({
    actionKind: "publish", targetId: "channel-fingerprint",
    payload: { taskId: null, reason }
  });
  assert.equal(approval.requestFingerprint, expected);
  assert.equal(db.approvals[0].request_fingerprint, expected);
  assert.match(expected, /^sha256:v1:[a-f0-9]{64}$/);
});

test("MFA-authenticated owner can decide an approval only once", async () => {
  const { call, auth, db } = setup();
  const requested = await call("/api/approvals", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ actionKind: "publish", reason: "Owner review before publishing", targetId: "channel-1" })
  });
  assert.equal(requested.status, 201);
  const id = (await requested.json()).approval.id;
  const decision = () => call("/api/approvals/" + id + "/decision", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ decision: "approved" })
  });
  assert.equal((await decision()).status, 200);
  assert.equal(db.approvals.find(x => x.id === id).status, "approved");
  assert.equal(db.auditLogs.filter(row => row.target_id === id && row.action === "approval.approved").length, 1);
  assert.equal(db.auditLogs.find(row => row.target_id === id)?.actor_id, "test-owner");
  assert.equal((await decision()).status, 409);
});

test("expired approval cannot be approved and creates no decision audit", async () => {
  const { call, auth, db } = setup();
  const requested = await call("/api/approvals", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ actionKind: "publish", reason: "Expired approval check", targetId: "channel-expired" })
  });
  assert.equal(requested.status, 201);
  const id = (await requested.json()).approval.id;
  db.approvals.find(row => row.id === id).expires_at = new Date(Date.now() - 1000).toISOString();

  const response = await call("/api/approvals/" + id + "/decision", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ decision: "approved" })
  });
  assert.equal(response.status, 409);
  assert.equal(db.approvals.find(row => row.id === id).status, "pending");
  assert.equal(db.auditLogs.some(row => row.target_id === id && row.action === "approval.approved"), false);
});

test("approval decision rolls back when its audit record cannot be written", async () => {
  const { call, auth, db } = setup();
  const requested = await call("/api/approvals", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ actionKind: "publish", reason: "Audit rollback check", targetId: "channel-rollback" })
  });
  assert.equal(requested.status, 201);
  const id = (await requested.json()).approval.id;
  db.failAuditWrites = true;
  const response = await call("/api/approvals/" + id + "/decision", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ decision: "approved" })
  });
  assert.equal(response.status, 500);
  assert.equal(db.approvals.find(x => x.id === id).status, "pending");
  assert.equal(db.auditLogs.some(row => row.target_id === id && row.action === "approval.approved"), false);
});

test("media upload rejects oversized streams even without Content-Length", async () => {
  const { call, auth, mediaObjects } = setup();
  const tooLarge = new Uint8Array(20 * 1024 * 1024 + 1);
  const response = await call("/api/media", {
    method: "POST",
    headers: { ...auth, "content-type": "image/png" },
    body: tooLarge
  });
  assert.equal(response.status, 413);
  assert.equal(mediaObjects.size, 0);
});

test("Story Studio API saves and reloads Character Bible and ordered scenes", async () => {
  const { call, auth, db } = setup();
  const projectResponse = await call("/api/projects", {method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({name:"Baxter Pilot",description:"Story Studio integration"})});
  const projectId = (await projectResponse.json()).project.id;
  const payload = {projectId,title:"Baxter: The Forgotten Kingdoms",logline:"A young honey badger discovers an ancient map.",language:"en",targetAudience:"Worldwide family adventure audience",
    characters:[{id:"baxter",name:"Baxter",species:"Honey Badger",role:"Hero",profile:{continuityLocks:["Honey Badger"]}},{id:"shayra",name:"Shayra",species:"White Tiger",role:"Companion",profile:{continuityLocks:["White Tiger"]}}],
    scenes:[{id:"scene-2",sequence:2,scene:{location:"Ancient forest"}},{id:"scene-1",sequence:1,scene:{location:"Hidden kingdom"}}]};
  const saved = await call("/api/story-projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify(payload)});
  assert.equal(saved.status,200);
  const savedData = await saved.json();
  assert.equal(savedData.story.characters.length,2);
  assert.equal(db.storyScenes.length,2);
  assert.equal(db.auditLogs.some(row=>row.action==="story_project.saved"),true);
  const loaded = await call("/api/story-projects?projectId="+projectId,{headers:auth});
  assert.equal(loaded.status,200);
  const story = (await loaded.json()).story;
  assert.deepEqual(story.scenes.map(scene=>scene.sequence),[1,2]);
  assert.equal(story.characters.find(character=>character.id==="baxter").species,"Honey Badger");
});

test("Story Studio API rejects missing projects and duplicate scene sequences", async () => {
  const { call, auth, db } = setup();
  const missing = await call("/api/story-projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId:"missing",title:"X",logline:"Y",language:"en",targetAudience:"Audience",characters:[],scenes:[]})});
  assert.equal(missing.status,404);
  await call("/api/projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({name:"Test project"})});
  const projectId=db.projects[0].id;
  const duplicate = await call("/api/story-projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId,title:"X",logline:"Y",language:"en",targetAudience:"Audience",characters:[],scenes:[{id:"a",sequence:1,scene:{}},{id:"b",sequence:1,scene:{}}]})});
  assert.equal(duplicate.status,400);
  assert.equal(db.storyProjects.length,0);
});



test("ElevenLabs voice catalogue requires a server-side API secret and returns filtered metadata", async () => {
  const {call,auth,env}=setup();
  env.ELEVENLABS_API_KEY = "";
  const missing=await call("/api/audio-voices/catalog?language=en",{headers:auth});
  assert.equal(missing.status,503);
  env.ELEVENLABS_API_KEY="test-elevenlabs-key";
  const originalFetch=globalThis.fetch;
  let requestedUrl="";
  let requestedKey="";
  globalThis.fetch=async(input,init={})=>{
    requestedUrl=String(input);
    requestedKey=new Headers(init.headers).get("xi-api-key")??"";
    return new Response(JSON.stringify({voices:[{voice_id:"voice-123",name:"Test Narrator",labels:{language:"en",gender:"female",age:"young"},preview_url:"https://example.test/preview.mp3"}],has_more:false,total_count:1}),{status:200,headers:{"content-type":"application/json"}});
  };
  try {
    const response=await call("/api/audio-voices/catalog?language=en&gender=female&age=young&search=narrator",{headers:auth});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.voices[0].voiceId,"voice-123");
    assert.equal(data.voices[0].labels.age,"young");
    assert.equal(requestedKey,"test-elevenlabs-key");
    const url=new URL(requestedUrl);
    assert.equal(url.pathname,"/v2/voices");
    assert.equal(url.searchParams.get("language"),"en");
    assert.equal(url.searchParams.get("gender"),"female");
    assert.equal(url.searchParams.get("age"),"young");
  } finally {
    globalThis.fetch=originalFetch;
  }
});

test("Google Gemini voice catalogue uses server-side service-account OAuth and returns voice metadata", async () => {
  const {call,auth,env}=setup();
  const missing=await call("/api/audio-voices/google/catalog",{headers:auth});
  assert.equal(missing.status,503);
  const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
  const der=new Uint8Array(await crypto.subtle.exportKey("pkcs8",pair.privateKey));
  let binary=""; for(const byte of der) binary+=String.fromCharCode(byte);
  const base64=btoa(binary).match(/.{1,64}/g).join("\\n");
  env.GOOGLE_CLOUD_PROJECT_ID="test-project";
  env.GOOGLE_SERVICE_ACCOUNT_EMAIL="riri-test@test-project.iam.gserviceaccount.com";
  env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n"+base64+"\\n-----END PRIVATE KEY-----\\n";
  const originalFetch=globalThis.fetch;
  const requests=[];
  globalThis.fetch=async(input,init={})=>{
    const url=String(input); requests.push({url,headers:new Headers(init.headers),body:init.body});
    if(url==="https://oauth2.googleapis.com/token") return new Response(JSON.stringify({access_token:"test-google-access-token"}),{status:200,headers:{"content-type":"application/json"}});
    return new Response(JSON.stringify({voices:[{id:"voice-google-1",name:"Warm Narrator",languageCode:"en-US",gender:"FEMALE",accent:"American",description:"Warm cinematic narrator"}],nextPageToken:"next-page"}),{status:200,headers:{"content-type":"application/json"}});
  };
  try {
    const response=await call("/api/audio-voices/google/catalog?search=narrator&pageSize=20",{headers:auth});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.provider,"google_gemini_tts");
    assert.equal(data.voices[0].voiceId,"voice-google-1");
    assert.equal(data.voices[0].languageCode,"en-US");
    assert.equal(data.nextPageToken,"next-page");
    assert.equal(requests.length,2);
    assert.ok(String(requests[0].body).includes("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer"));
    assert.equal(requests[1].headers.get("authorization"),"Bearer test-google-access-token");
    const url=new URL(requests[1].url);
    assert.equal(url.searchParams.get("search"),"narrator");
    assert.equal(url.searchParams.get("pageSize"),"20");
  } finally {
    globalThis.fetch=originalFetch;
  }
});

test("Audio voice API saves and reloads owner-selected English and Hindi voices", async () => {
  const {call,auth,db}=setup();
  await call("/api/projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({name:"Baxter"})});
  const projectId=db.projects[0].id;
  for (const voice of [{language:"en",gender:"female",ageCategory:"mature_adult",voiceLabel:"English Narrator"},{language:"hi",gender:"male",ageCategory:"senior",voiceLabel:"Hindi Narrator"}]) {
    const response=await call("/api/audio-voices",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId,...voice,provider:"manual"})});
    assert.equal(response.status,200);
  }
  const loaded=await call("/api/audio-voices?projectId="+projectId,{headers:auth});
  assert.equal(loaded.status,200);
  const selections=(await loaded.json()).selections;
  assert.equal(selections.length,2);
  assert.equal(selections.find(x=>x.language==="en").gender,"female");
  assert.equal(selections.find(x=>x.language==="en").ageCategory,"mature_adult");
  assert.equal(selections.find(x=>x.language==="hi").gender,"male");
  assert.equal(selections.find(x=>x.language==="hi").ageCategory,"senior");
});

test("Audio voice API rejects unsupported language, gender and unknown project", async () => {
  const {call,auth,db}=setup();
  const missing=await call("/api/audio-voices",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId:"missing",language:"fr",gender:"robot",voiceLabel:"Test"})});
  assert.equal(missing.status,400);
  const projectMissing=await call("/api/audio-voices",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId:"missing",language:"en",gender:"female",voiceLabel:"Test"})});
  assert.equal(projectMissing.status,404);
});

test("Audio generation preflight reports saved age category and never claims generation is enabled", async () => {
  const {call,auth,db}=setup();
  await call("/api/projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({name:"Baxter"})});
  const projectId=db.projects[0].id;
  db.audioVoiceSelections.push({id:"voice-1",project_id:projectId,language:"en",voice_gender:"female",age_category:"senior",voice_label:"Senior Narrator",provider:"elevenlabs",provider_voice_id:"voice-demo"});
  const response=await call("/api/audio-generation/preflight",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId,language:"en",text:"Welcome to the Forgotten Kingdoms."})});
  assert.equal(response.status,200);
  const result=(await response.json()).preflight;
  assert.equal(result.voice.ageCategory,"senior");
  assert.equal(result.voice.gender,"female");
  assert.equal(result.canGenerate,false);
  assert.equal(result.execution,"not_connected");
});

test("Movie Editor timeline API saves, reloads and enforces project asset ownership", async () => {
  const { call, auth, db } = setup();
  await call("/api/projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({name:"Baxter"})});
  const projectId=db.projects[0].id;
  db.mediaAssets.push({id:"audio-en",project_id:projectId});
  const payload={projectId,durationMs:12000,tracks:[{id:"track-1",kind:"dialogue",language:"en",assetId:"audio-en",startMs:0,durationMs:8000,gainMilliDb:0,muted:false}]};
  const saved=await call("/api/movie-timelines",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify(payload)});
  assert.equal(saved.status,200);
  const timeline=(await saved.json()).timeline;
  assert.equal(timeline.tracks.length,1);
  const loaded=await call("/api/movie-timelines?id="+timeline.id+"&projectId="+projectId,{headers:auth});
  assert.equal(loaded.status,200);
  assert.equal((await loaded.json()).timeline.tracks[0].assetId,"audio-en");
  const foreign=await call("/api/movie-timelines",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({...payload,tracks:[{...payload.tracks[0],assetId:"foreign"}]})});
  assert.equal(foreign.status,400);
});

test("Movie Editor timeline API rejects invalid track timing and missing project scope", async () => {
  const { call, auth, db } = setup();
  const missing=await call("/api/movie-timelines?id=x",{headers:auth});
  assert.equal(missing.status,400);
  await call("/api/projects",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({name:"Baxter"})});
  const projectId=db.projects[0].id;
  const invalid=await call("/api/movie-timelines",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({projectId,durationMs:1000,tracks:[{id:"t",kind:"music",language:"en",assetId:"missing",startMs:900,durationMs:200,gainMilliDb:0,muted:false}]})});
  assert.equal(invalid.status,400);
});

test("task queue validates input and persists a valid scoped task", async () => {
  const { call, auth, db } = setup();
  const invalid = await call("/api/tasks", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ agentId: "planner", objective: " " })
  });
  assert.equal(invalid.status, 400);
  await call("/api/projects", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ name: "Agent task test project" })
  });
  const projectId = db.projects[0].id;
  const unknownAgent = await call("/api/tasks", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ agentId: "not-registered", objective: "Prepare episode outline", projectId })
  });
  assert.equal(unknownAgent.status, 400);
  const queued = await call("/api/tasks", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ agentId: "project-planner", objective: "Prepare episode outline", projectId })
  });
  assert.equal(queued.status, 201);
  assert.equal((await queued.json()).task.status, "queued");
  assert.equal((await (await call("/api/tasks", { headers: auth })).json()).tasks.length, 1);
});

test("media upload stores a valid small file and writes an audit event", async () => {
  const { call, auth, mediaObjects, db } = setup();
  const response = await call("/api/media", {
    method: "POST",
    headers: { ...auth, "content-type": "image/png" },
    body: new Uint8Array([137, 80, 78, 71])
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.asset.sizeBytes, 4);
  assert.equal(typeof result.asset.id, "string");
  assert.match(result.asset.checksumSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.asset.visibility, "private");
  assert.equal(mediaObjects.size, 1);
  assert.equal(db.auditLogs.some(row => row.action === "media.uploaded"), true);
});

test("private media content requires owner auth and streams the stored object", async () => {
  const { call, auth, db, mediaObjects } = setup();
  db.mediaAssets.push({ id: "audio-asset-1", project_id: "project-1", object_key: "private/audio-1.mp3", media_type: "audio", mime_type: "audio/mpeg", size_bytes: 4, visibility: "private" });
  mediaObjects.set("private/audio-1.mp3", { body: new Uint8Array([1, 2, 3, 4]), options: {} });
  const unauthorized = await call("/api/media/audio-asset-1/content");
  assert.equal(unauthorized.status, 401);
  const missing = await call("/api/media/unknown/content", { headers: auth });
  assert.equal(missing.status, 404);
  const response = await call("/api/media/audio-asset-1/content", { headers: auth });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4]);
});

test("media upload rejects unsupported MIME types", async () => {
  const { call, auth, mediaObjects } = setup();
  const response = await call("/api/media", {
    method: "POST",
    headers: { ...auth, "content-type": "application/octet-stream" },
    body: new Uint8Array([1, 2, 3])
  });
  assert.equal(response.status, 415);
  assert.equal(mediaObjects.size, 0);
});

test("oversized JSON request is rejected without writing a project", async () => {
  const { call, auth, db } = setup();
  const oversized = JSON.stringify({ name: "x".repeat(70 * 1024), description: "too large" });
  const response = await call("/api/projects", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: oversized
  });
  assert.equal(response.status, 400);
  assert.equal(db.projects.length, 0);
});

test("malformed JSON returns a validation error without writing a project", async () => {
  const { call, auth, db } = setup();
  const response = await call("/api/projects", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: "{bad-json"
  });
  assert.equal(response.status, 400);
  assert.equal(db.projects.length, 0);
});

test("speech approval consumption fails closed when no trusted server-side approval record is wired", async()=> {
 const {call,auth,db}=setup();
 const payload={requestId:"speech-approval-1",requestFingerprint:"client-controlled",approvedBy:"owner",approvedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),maxCostMinor:80,estimatedCostMinor:60,requestMaxCostMinor:100,currency:"USD"};
 const response=await call("/api/audio-generation/approvals/consume",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify(payload)});
 assert.equal(response.status,503);
 assert.deepEqual(await response.json(),{ok:false,error:"server_side_approval_record_required"});
 assert.equal(db.speechApprovalConsumptions.length,0);
});
test("speech approval consumption fails closed for expired and over-budget client claims",async()=>{
 const {call,auth,db}=setup();
 const base={requestId:"speech-approval-expired",requestFingerprint:"fingerprint-123",approvedBy:"owner",approvedAt:new Date(Date.now()-120000).toISOString(),expiresAt:new Date(Date.now()-60000).toISOString(),maxCostMinor:80,estimatedCostMinor:60,requestMaxCostMinor:100,currency:"USD"};
 const expired=await call("/api/audio-generation/approvals/consume",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify(base)});
 assert.equal(expired.status,503);
 assert.deepEqual(await expired.json(),{ok:false,error:"server_side_approval_record_required"});
 const over=await call("/api/audio-generation/approvals/consume",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({...base,requestId:"speech-approval-over",expiresAt:new Date(Date.now()+60000).toISOString(),estimatedCostMinor:81})});
 assert.equal(over.status,503);
 assert.deepEqual(await over.json(),{ok:false,error:"server_side_approval_record_required"});
 assert.equal(db.speechApprovalConsumptions.length,0);
});

test("API enforces persisted route permissions and denies missing grants", async () => {
  const { call, auth, db } = setup();
  db.ownerPermissionGrants = db.ownerPermissionGrants.filter(row => row.permission !== "clients:read");
  assert.equal((await call("/api/clients", { headers: auth })).status, 403);
  assert.equal((await call("/api/projects", { headers: auth })).status, 200);
});

test("API fails closed when persisted permission grants cannot be loaded", async () => {
  const { call, auth, db } = setup();
  const original = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (sql.includes("FROM owner_permission_grants")) return { bind(){return this;}, async all(){return {success:false,results:[]};} };
    return original(sql);
  };
  assert.equal((await call("/api/projects", { headers: auth })).status, 401);
});

test("API keeps project read and write permissions independent by HTTP method", async () => {
  const { call, auth, db } = setup();
  db.ownerPermissionGrants = db.ownerPermissionGrants.filter(row => row.permission !== "owner:write");

  const read = await call("/api/projects", { headers: auth });
  assert.equal(read.status, 200);

  const write = await call("/api/projects", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ name: "Permission boundary check" })
  });
  assert.equal(write.status, 403);
  assert.equal(db.projects.length, 0);
});

test("API keeps approval listing separate from approval decision permission", async () => {
  const { call, auth, db } = setup();
  db.ownerPermissionGrants = db.ownerPermissionGrants.filter(row => row.permission !== "approval:decide");

  const list = await call("/api/approvals", { headers: auth });
  assert.equal(list.status, 200);

  const decide = await call("/api/approvals/11111111-1111-4111-8111-111111111111/decision", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ decision: "approved" })
  });
  assert.equal(decide.status, 403);
});



test("first-owner bootstrap is unavailable outside staging and without owner-controlled bindings", async () => {
  const { call, env, db } = setup();
  Object.assign(env, { OWNER_BOOTSTRAP_TOKEN:"A".repeat(43), OWNER_BOOTSTRAP_OWNER_ID:"owner-primary" });
  const outsideStaging = await call("/api/auth/bootstrap/first-owner", {
    method:"POST", headers:{"content-type":"application/json",origin:"https://hq.example.test","cf-connecting-ip":"203.0.113.9"},
    body:JSON.stringify({credential:"strong-owner-credential",bootstrapToken:"A".repeat(43)})
  });
  assert.equal(outsideStaging.status,404);
  env.ENVIRONMENT = "staging";
  delete env.OWNER_BOOTSTRAP_TOKEN;
  const missingSecret = await call("/api/auth/bootstrap/first-owner", {
    method:"POST", headers:{"content-type":"application/json",origin:"https://hq.example.test","cf-connecting-ip":"203.0.113.9"},
    body:JSON.stringify({credential:"strong-owner-credential",bootstrapToken:"A".repeat(43)})
  });
  assert.equal(missingSecret.status,404);
  assert.equal(db.ownerCredentials.length,0);
});

test("first-owner bootstrap enforces exact origin, JSON content type and trusted edge source", async () => {
  const { call, env, db } = setup();
  Object.assign(env, { ENVIRONMENT:"staging", OWNER_BOOTSTRAP_TOKEN:"A".repeat(43), OWNER_BOOTSTRAP_OWNER_ID:"owner-primary" });
  const body = JSON.stringify({credential:"strong-owner-credential",bootstrapToken:"A".repeat(43)});
  const blockedOrigin = await call("/api/auth/bootstrap/first-owner", {
    method:"POST", headers:{"content-type":"application/json",origin:"https://evil.example","cf-connecting-ip":"203.0.113.9"}, body
  });
  assert.equal(blockedOrigin.status,403);
  const noSource = await call("/api/auth/bootstrap/first-owner", {
    method:"POST", headers:{"content-type":"application/json",origin:"https://hq.example.test"}, body
  });
  assert.equal(noSource.status,400);
  const wrongContentType = await call("/api/auth/bootstrap/first-owner", {
    method:"POST", headers:{"content-type":"text/plain",origin:"https://hq.example.test","cf-connecting-ip":"203.0.113.9"}, body
  });
  assert.equal(wrongContentType.status,415);
  assert.equal(db.ownerCredentials.length,0);
});

test("first-owner bootstrap rejects oversized streamed JSON bodies before creating credentials", async () => {
  const { call, env, db } = setup();
  const token = "A".repeat(43);
  Object.assign(env, { ENVIRONMENT:"staging", OWNER_BOOTSTRAP_TOKEN:token, OWNER_BOOTSTRAP_OWNER_ID:"owner-primary" });
  const headers = {"content-type":"application/json",origin:"https://hq.example.test","cf-connecting-ip":"203.0.113.9"};
  const oversized = JSON.stringify({credential:"x".repeat(70 * 1024),bootstrapToken:token});
  const response = await call("/api/auth/bootstrap/first-owner", {method:"POST",headers,body:oversized});
  assert.equal(response.status,409);
  assert.equal(db.ownerCredentials.length,0);
  assert.equal(db.ownerBootstrapState.length,0);
  assert.equal(db.ownerPermissionGrants.some(row=>row.owner_id==="owner-primary"),false);
  assert.equal(db.auditLogs.some(row=>row.action==="owner.bootstrap.completed"),false);
});

test("first-owner bootstrap creates one owner once, never returns a session, and rejects replay", async () => {
  const { call, env, db } = setup();
  const token = "A".repeat(43);
  Object.assign(env, { ENVIRONMENT:"staging", OWNER_BOOTSTRAP_TOKEN:token, OWNER_BOOTSTRAP_OWNER_ID:"owner-primary" });
  const headers = {"content-type":"application/json",origin:"https://hq.example.test","cf-connecting-ip":"203.0.113.9"};
  const body = JSON.stringify({credential:"a-strong-owner-credential-123",bootstrapToken:token});
  const first = await call("/api/auth/bootstrap/first-owner", {method:"POST",headers,body});
  assert.equal(first.status,201);
  assert.deepEqual(await first.json(),{ok:true,ownerCreated:true,mfaEnrollmentRequired:true});
  assert.equal(first.headers.get("set-cookie"),null);
  assert.equal(db.ownerCredentials.length,1);
  assert.match(db.ownerCredentials[0].credential_hash,/^pbkdf2-sha256\$310000\$/);
  assert.equal(db.ownerPermissionGrants.filter(row=>row.owner_id==="owner-primary"&&row.granted===1).length,13);
  assert.equal(db.ownerBootstrapState.length,1);
  assert.equal(db.auditLogs.filter(row=>row.action==="owner.bootstrap.completed").length,1);
  assert.equal(db.auditLogs[0].detail_json.includes("a-strong-owner-credential-123"),false);
  assert.equal(db.auditLogs[0].detail_json.includes(token),false);
  const replay = await call("/api/auth/bootstrap/first-owner", {method:"POST",headers,body});
  assert.equal(replay.status,409);
  assert.equal(db.ownerCredentials.length,1);
  assert.equal(db.ownerPermissionGrants.filter(row=>row.owner_id==="owner-primary"&&row.granted===1).length,13);
  assert.equal(db.auditLogs.filter(row=>row.action==="owner.bootstrap.completed").length,1);
});

test("owner login challenge endpoint enforces exact configured origin", async () => {
  const { call } = setup();
  const response = await call("/api/auth/login/challenge", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ credential: "long-enough-test-credential" })
  });
  assert.equal(response.status, 403);
});

test("owner login challenge endpoint requires a trusted edge source address", async () => {
  const { call } = setup();
  const response = await call("/api/auth/login/challenge", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://hq.example.test" },
    body: JSON.stringify({ credential: "long-enough-test-credential" })
  });
  assert.equal(response.status, 400);
});

test("owner login challenge endpoint fails closed when server TOTP key is not configured", async () => {
  const { call } = setup();
  const response = await call("/api/auth/login/challenge", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://hq.example.test", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ credential: "long-enough-test-credential" })
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "Owner authentication is unavailable" });
});

test("owner login completion endpoint fails closed without server TOTP configuration", async () => {
  const { call } = setup();
  const response = await call("/api/auth/login/complete", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://hq.example.test", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({
      credential: "long-enough-test-credential",
      attemptId: "22222222-2222-4222-8222-222222222222",
      challengeId: "11111111-1111-4111-8111-111111111111",
      code: "123456"
    })
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "Owner authentication is unavailable" });
});

test("owner MFA enrollment start enforces exact configured origin", async () => {
  const { call } = setup();
  const response = await call("/api/auth/mfa/enroll/start", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ credential: "long-enough-test-credential" })
  });
  assert.equal(response.status, 403);
});

test("owner MFA enrollment start requires a trusted edge source address", async () => {
  const { call } = setup();
  const response = await call("/api/auth/mfa/enroll/start", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://hq.example.test" },
    body: JSON.stringify({ credential: "long-enough-test-credential" })
  });
  assert.equal(response.status, 400);
});

test("owner MFA enrollment endpoints fail closed without server TOTP encryption configuration", async () => {
  const { call } = setup();
  const headers = { "content-type": "application/json", origin: "https://hq.example.test", "cf-connecting-ip": "203.0.113.9" };
  const start = await call("/api/auth/mfa/enroll/start", {
    method: "POST", headers, body: JSON.stringify({ credential: "long-enough-test-credential" })
  });
  assert.equal(start.status, 503);
  assert.deepEqual(await start.json(), { ok: false, error: "Owner MFA enrollment is unavailable" });
  const complete = await call("/api/auth/mfa/enroll/complete", {
    method: "POST", headers,
    body: JSON.stringify({ credential: "long-enough-test-credential", attemptId: "22222222-2222-4222-8222-222222222222", challengeId: "11111111-1111-4111-8111-111111111111", code: "123456" })
  });
  assert.equal(complete.status, 503);
  assert.deepEqual(await complete.json(), { ok: false, error: "Owner MFA enrollment is unavailable" });
});


test("API denies unknown routes and unsupported methods by default", async () => {
  const { call, auth, db } = setup();
  const unknown = await call("/api/owner/unregistered-action", { headers: auth });
  assert.equal(unknown.status, 404);
  const unsupportedMethod = await call("/api/projects", {
    method: "DELETE",
    headers: auth
  });
  assert.equal(unsupportedMethod.status, 404);
  assert.equal(db.projects.length, 0);
});

test("ElevenLabs speech executes only after a matching owner-approved request and records the private asset", async () => {
  const { call, auth, db, env, mediaObjects } = setup();
  Object.assign(env, { ELEVENLABS_API_KEY: "test-elevenlabs-key", ELEVENLABS_COST_PER_1000_CHARS_MINOR: "7", ELEVENLABS_BILLING_CURRENCY: "USD" });
  db.projects.push({ id: "project-speech-1", name: "Baxter" });
  db.audioVoiceSelections.push({ id: "voice-selection-1", project_id: "project-speech-1", language: "en", provider: "elevenlabs", provider_voice_id: "voice-123" });
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async (url, init) => {
    providerCalls++;
    assert.match(String(url), /voice-123/);
    assert.equal(init.headers["xi-api-key"], "test-elevenlabs-key");
    return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
  };
  try {
    const requested = await call("/api/audio-generation/approvals", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ projectId: "project-speech-1", language: "en", text: "Hello Baxter", reason: "Generate approved narration" })
    });
    assert.equal(requested.status, 201);
    const approval = (await requested.json()).approval;
    const decision = await call("/api/approvals/" + approval.id + "/decision", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ decision: "approved" })
    });
    assert.equal(decision.status, 200);
    const executed = await call("/api/audio-generation/execute", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ approvalId: approval.id })
    });
    assert.equal(executed.status, 201);
    const asset = (await executed.json()).asset;
    assert.equal(asset.mimeType, "audio/mpeg");
    assert.equal(providerCalls, 1);
    assert.equal(typeof db.approvals[0].consumed_at, "string");
    assert.equal(db.approvals[0].executed_by, "test-owner");
    assert.equal(db.mediaAssets.length, 1);
    assert.equal(db.auditLogs.some(row => row.action === "approval.execution_authorized"), true);
    assert.equal(db.auditLogs.some(row => row.action === "approval.execution_succeeded"), true);
    assert.equal(mediaObjects.has(asset.objectKey), true);

    const replay = await call("/api/audio-generation/execute", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ approvalId: approval.id })
    });
    assert.equal(replay.status, 409);
    assert.equal(providerCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ElevenLabs speech execution rejects an unapproved request without calling the provider", async () => {
  const { call, auth, db, env } = setup();
  Object.assign(env, { ELEVENLABS_API_KEY: "test-elevenlabs-key", ELEVENLABS_COST_PER_1000_CHARS_MINOR: "7", ELEVENLABS_BILLING_CURRENCY: "USD" });
  db.projects.push({ id: "project-speech-2", name: "Baxter" });
  db.audioVoiceSelections.push({ id: "voice-selection-2", project_id: "project-speech-2", language: "hi", provider: "elevenlabs", provider_voice_id: "voice-456" });
  let providerCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { providerCalls++; return new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } }); };
  try {
    const requested = await call("/api/audio-generation/approvals", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ projectId: "project-speech-2", language: "hi", text: "नमस्ते" })
    });
    assert.equal(requested.status, 201);
    const approvalId = (await requested.json()).approval.id;
    const executed = await call("/api/audio-generation/execute", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ approvalId })
    });
    assert.equal(executed.status, 409);
    assert.equal(providerCalls, 0);
    assert.equal(db.approvals[0].consumed_at ?? null, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
