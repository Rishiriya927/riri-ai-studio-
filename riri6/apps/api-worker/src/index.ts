export interface Env {
  RIRI_DB?: D1Database;
  OWNER_API_TOKEN?: string;
  ENVIRONMENT?: string;
}

type JsonRecord = Record<string, unknown>;

function json(data: JsonRecord, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function unauthorized(): Response {
  return json({ ok: false, error: "Unauthorized" }, 401);
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authorized(request: Request, env: Env): boolean {
  const expected = env.OWNER_API_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  return Boolean(expected && supplied && safeEqual(expected, supplied));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "riri-6-api", environment: env.ENVIRONMENT ?? "development" });
    }

    if (url.pathname.startsWith("/api/")) {
      if (!authorized(request, env)) return unauthorized();
      if (request.method === "GET" && url.pathname === "/api/owner/summary") {
        if (!env.RIRI_DB) return json({ ok: false, error: "Database binding is not configured" }, 503);
        const result = await env.RIRI_DB.prepare("SELECT COUNT(*) AS total FROM projects").first<{ total: number }>();
        return json({ ok: true, projects: result?.total ?? 0 });
      }
      return json({ ok: false, error: "Route not implemented" }, 404);
    }

    return json({ ok: false, error: "Not found" }, 404);
  },
};
