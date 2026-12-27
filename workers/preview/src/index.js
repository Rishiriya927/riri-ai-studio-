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

    const approvedPatchExecutionMatch = url.pathname.match(/^\\/api\\/approvals\\/([0-9a-f-]{36})\\/execute-patch$/i);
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

    return json({ ok: false, error: "Route not found" }, 404, origin);
  }
};
