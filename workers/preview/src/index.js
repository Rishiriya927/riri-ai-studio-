import { OwnerLoginRateLimiter } from "./auth/login-rate-limiter-do.js";
export { OwnerLoginRateLimiter };
import { publicAgentCatalog, publicAgentRuntimeStatus } from "./agents/registry.js";
import { handleOwnerAuth } from "./auth/owner-auth.js";
import { handleAgentTaskApi } from "./agents/task-api.js";
import { handleApprovalApi } from "./agents/approval-api.js";
import { handleApprovedPatchExecutionApi } from "./agents/approved-patch-api.js";
import { handleOrchestratorApi, handleOrchestratorAdvanceApi } from "./agents/orchestrator-api.js";
import { handleAgentExecutionApi } from "./agents/task-execution-api.js";
import { handleAgentRegistrySyncApi } from "./agents/registry-sync-api.js";
import { runScheduledDevOpsCheck } from "./agents/devops-scheduled-check.js";
import { recoverExpiredAgentTasks } from "./agents/task-lease-recovery.js";
import { runScheduledAgentTaskBatch } from "./agents/scheduled-task-worker.js";
import { runScheduledOrchestratorContinuation } from "./agents/scheduled-orchestrator-continuation.js";

function allowedOrigins(env) {
  const configuredOrigin = typeof env?.RIRI6_APP_ORIGIN === "string" ? env.RIRI6_APP_ORIGIN.trim() : "";
  if (!configuredOrigin) return new Set();
  try {
    const parsed = new URL(configuredOrigin);
    if (parsed.protocol !== "https:" || parsed.origin !== configuredOrigin) return new Set();
    return new Set([parsed.origin]);
  } catch {
    return new Set();
  }
}

function json(data, status = 200, origin = "") {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-CSRF-Token";
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export default {
  async scheduled(controller, env, ctx) {
    const checks = [];
    // Read-only DevOps monitoring has its own explicit opt-in and never
    // enables database task recovery or queue execution.
    if (env?.DEVOPS_READONLY_CHECKS_ENABLED === "true") {
      checks.push(runScheduledDevOpsCheck(env));
    }
    // Lease recovery is a separate, write-capable background operation and
    // remains disabled unless the owner explicitly enables full autonomy.
    if (env?.DEVOPS_AUTONOMY_ENABLED === "true" && env?.RIRI6_DB) {
      checks.push(recoverExpiredAgentTasks(env).catch(() => {
        console.log(JSON.stringify({ event: "riri_task_lease_recovery_failed" }));
        return { ok: false, error: "task_lease_recovery_failed" };
      }));
    }
    // Queue execution is separately opt-in and internally restricted to
    // owner-mapped project riri-6 plus server-approved read-only operations.
    if (env?.AGENT_PLAN_CONTINUATION_ENABLED === "true") {
      checks.push(runScheduledOrchestratorContinuation(env).catch(() => ({ ok: false, error: "scheduled_orchestrator_continuation_failed" })));
    }
    if (env?.AGENT_SCHEDULED_EXECUTION_ENABLED === "true") {
      checks.push(runScheduledAgentTaskBatch(env).catch(() => {
        console.log(JSON.stringify({ event: "riri_scheduled_agent_batch_failed" }));
        return { ok: false, error: "scheduled_task_batch_failed" };
      }));
    }
    ctx.waitUntil(Promise.allSettled(checks));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const ALLOWED_ORIGINS = allowedOrigins(env);

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return json({ ok: false, error: "Origin not allowed" }, 403);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token",
          "Access-Control-Allow-Credentials": "true",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }

    if (url.pathname === "/api/agents/registry/sync") {
      const registryResponse = await handleAgentRegistrySyncApi(request, env);
      const headers = new Headers(registryResponse.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(registryResponse.body, {
        status: registryResponse.status,
        statusText: registryResponse.statusText,
        headers
      });
    }

    if (url.pathname === "/api/agents/execute") {
      const executionResponse = await handleAgentExecutionApi(request, env);
      const headers = new Headers(executionResponse.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(executionResponse.body, {
        status: executionResponse.status,
        statusText: executionResponse.statusText,
        headers
      });
    }

    const orchestratorAdvanceMatch = url.pathname.match(/^\/api\/orchestrator\/plans\/([a-zA-Z0-9-]{1,128})\/advance$/);
    if (orchestratorAdvanceMatch) {
      const response = await handleOrchestratorAdvanceApi(request, env, orchestratorAdvanceMatch[1]);
      const headers = new Headers(response.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    if (url.pathname === "/api/orchestrator/plans") {
      const response = await handleOrchestratorApi(request, env);
      const headers = new Headers(response.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    const approvedPatchExecutionMatch = url.pathname.match(/^\/api\/approvals\/([0-9a-f-]{36})\/execute-patch$/i);
    if (approvedPatchExecutionMatch) {
      const response = await handleApprovedPatchExecutionApi(request, env, approvedPatchExecutionMatch[1]);
      const headers = new Headers(response.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type, X-CSRF-Token");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    if (url.pathname === "/api/approvals" || url.pathname.startsWith("/api/approvals/")) {
      const approvalResponse = await handleApprovalApi(request, env);
      const headers = new Headers(approvalResponse.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type, X-CSRF-Token");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(approvalResponse.body, {
        status: approvalResponse.status,
        statusText: approvalResponse.statusText,
        headers
      });
    }

    if (url.pathname.startsWith("/api/agents/tasks")) {
      const taskResponse = await handleAgentTaskApi(request, env);
      const headers = new Headers(taskResponse.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(taskResponse.body, {
        status: taskResponse.status,
        statusText: taskResponse.statusText,
        headers
      });
    }

    if (url.pathname.startsWith("/api/auth/")) {
      const authResponse = await handleOwnerAuth(request, env);
      const headers = new Headers(authResponse.headers);
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Content-Type");
        headers.set("Access-Control-Allow-Credentials", "true");
        headers.append("Vary", "Origin");
      }
      return new Response(authResponse.body, {
        status: authResponse.status,
        statusText: authResponse.statusText,
        headers
      });
    }

    if (request.method === "GET" && url.pathname === "/api/agents/catalog") {
      return json({
        ok: true,
        service: "RiRi 6.0 Agent Workforce",
        execution: publicAgentRuntimeStatus(env).execution.state,
        runtime: publicAgentRuntimeStatus(env),
        count: publicAgentCatalog().length,
        agents: publicAgentCatalog(),
        note: "Agent specifications are registered. Runtime status reflects configuration only; live provider execution must be separately verified."
      }, 200, origin);
    }

    if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/api/health")) {
      try {
        const dbCheck = await env.RIRI6_DB.prepare("SELECT 1 AS ok").first();
        return json({
          ok: true,
          service: "RiRi AI Autonomous Business OS 6.0 Preview API",
          environment: "preview",
          database: dbCheck?.ok === 1 ? "connected" : "unavailable",
          timestamp: new Date().toISOString()
        }, 200, origin);
      } catch (error) {
        return json({
          ok: false,
          service: "RiRi AI Autonomous Business OS 6.0 Preview API",
          environment: "preview",
          database: "error",
          error: "Preview database health check failed"
        }, 503, origin);
      }
    }

    if (request.method === "GET" && url.pathname === "/") {
      const headers = {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer"
      };
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers["Access-Control-Allow-Credentials"] = "true";
        headers["Vary"] = "Origin";
      }
      return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>RiRi 6.0 — Preview Control Center</title>
<style>
:root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui,sans-serif;background:#0b1020;color:#edf2ff}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at top,#1a2850 0,#0b1020 55%);padding:40px 20px}
main{max-width:920px;margin:0 auto}.eyebrow{color:#91a9e8;letter-spacing:.16em;text-transform:uppercase;font-size:12px;font-weight:700}
h1{font-size:clamp(34px,7vw,58px);margin:12px 0}.sub{color:#b7c4e4;font-size:17px;line-height:1.6;max-width:680px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:30px 0}
article{border:1px solid #2b3a60;background:#121b32;border-radius:16px;padding:20px}
h2{font-size:17px;margin:0 0 8px}p{color:#aebcda;line-height:1.5;margin:0}
a{display:inline-block;color:#dce7ff;text-decoration:none;border:1px solid #425987;border-radius:10px;padding:11px 15px;margin:6px 8px 0 0}
a:hover{background:#203154}.foot{font-size:13px;color:#8394bb;margin-top:28px}
</style>
</head>
<body><main>
<div class="eyebrow">Autonomous Business OS · Preview</div>
<h1>RiRi AI Studio 6.0</h1>
<p class="sub">Preview Control Center — inspect service health and the registered agent workforce. Agent registration does not imply live provider execution.</p>
<section class="grid">
<article><h2>Service health</h2><p>Check the Preview Worker and staging database connection.</p><a href="/health">Open health check</a></article>
<article><h2>Agent workforce</h2><p>Review registered agents and runtime configuration state.</p><a href="/api/agents/catalog">Open agent catalog</a></article>
<article><h2>API status</h2><p>Use the health and catalog endpoints as read-only diagnostics.</p><a href="/api/health">API health</a></article>
</section>
<p class="foot">Preview environment · No production actions are exposed on this page.</p>
</main></body></html>`, { status: 200, headers });
    }

    return json({ ok: false, error: "Route not found" }, 404, origin);
  }
};
