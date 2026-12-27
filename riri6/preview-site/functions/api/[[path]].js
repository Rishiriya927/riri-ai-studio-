const STAGING_API_ORIGIN = "https://riri-ai-business-os-6-staging.udaandigitalstudio533.workers.dev";
const OWNER_AUTH_API_ORIGIN = "https://riri6-api-preview.udaandigitalstudio533.workers.dev";

async function proxy(request) {
  const incoming = new URL(request.url);
  // Owner authentication is served by the Worker that contains the hardened
  // bootstrap/MFA/session implementation. Keep existing Studio/business APIs
  // on their current staging Worker until their route contracts are migrated.
  const origin = incoming.pathname.startsWith("/api/auth/")
    ? OWNER_AUTH_API_ORIGIN
    : STAGING_API_ORIGIN;
  const upstream = new URL(incoming.pathname + incoming.search, origin);
  const forwarded = new Request(upstream.toString(), request);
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
