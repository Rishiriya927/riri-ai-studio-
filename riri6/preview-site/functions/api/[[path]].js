const STAGING_API_ORIGIN = "https://riri-ai-business-os-6-staging.udaandigitalstudio533.workers.dev";
const OWNER_AUTH_API_ORIGIN = "https://riri6-api-preview.udaandigitalstudio533.workers.dev";
const OWNER_AUTH_CANONICAL_ORIGIN = "https://riri6-staging.pages.dev";

function sameOriginBrowserRequest(request, incoming) {
  const origin = request.headers.get("Origin");
  const referer = request.headers.get("Referer");
  if (!origin && !referer) return false;
  if (origin && origin !== incoming.origin) return false;
  if (referer) {
    try {
      if (new URL(referer).origin !== incoming.origin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function proxy(request) {
  const incoming = new URL(request.url);
  const isOwnerAuth = incoming.pathname.startsWith("/api/auth/");
  // Owner authentication is served by the Worker that contains the hardened
  // bootstrap/MFA/session implementation. Keep existing Studio/business APIs
  // on their current staging Worker until their route contracts are migrated.
  const origin = isOwnerAuth ? OWNER_AUTH_API_ORIGIN : STAGING_API_ORIGIN;
  const upstream = new URL(incoming.pathname + incoming.search, origin);
  const headers = new Headers(request.headers);

  if (isOwnerAuth) {
    // Preview Pages hostnames are per-deployment and cannot be hard-coded in
    // the Worker allowlist. First validate the browser request against the
    // exact Pages host that received it, then forward a canonical trusted
    // origin to the Worker. Never convert a cross-origin request into trusted
    // traffic, and fail closed when browser provenance is absent.
    if (!sameOriginBrowserRequest(request, incoming)) {
      return new Response(JSON.stringify({ ok: false, error: "origin_not_allowed" }), {
        status: 403,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    headers.set("Origin", OWNER_AUTH_CANONICAL_ORIGIN);
    headers.set("Referer", OWNER_AUTH_CANONICAL_ORIGIN + incoming.pathname);
  }

  const forwarded = new Request(upstream.toString(), {
    method: request.method,
    headers,
    body: request.body,
    redirect: request.redirect,
    ...(request.body ? { duplex: "half" } : {}),
  });
  return fetch(forwarded);
}

export async function onRequest(context) {
  if (!context.request.url.startsWith("https://")) {
    return new Response(JSON.stringify({ ok: false, error: "HTTPS is required" }), {
      status: 400,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  try {
    return await proxy(context.request);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Staging API proxy unavailable" }), {
      status: 502,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
}
