import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

test("Pages API proxy routes owner auth to the hardened Worker and keeps business APIs on staging", async () => {
  const { onRequest } = await import(pathToFileURL(resolve("preview-site/functions/api/[[path]].js")).href);
  const originalFetch = globalThis.fetch;
  const forwarded = [];
  globalThis.fetch = async request => {
    forwarded.push(request);
    return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const authRequest = new Request("https://riri6-staging.pages.dev/api/auth/login?source=studio", {
      method: "POST",
      headers: { origin: "https://riri6-staging.pages.dev", cookie: "session-cookie", "x-csrf-token": "test-csrf-token", "content-type": "application/json" },
      body: '{"password":"not-a-real-secret"}',
    });
    const authResponse = await onRequest({ request: authRequest });
    assert.equal(authResponse.status, 200);
    assert.equal(new URL(forwarded[0].url).hostname, "riri6-api-preview.udaandigitalstudio533.workers.dev");
    assert.equal(new URL(forwarded[0].url).pathname, "/api/auth/login");
    assert.equal(new URL(forwarded[0].url).search, "?source=studio");
    assert.equal(forwarded[0].headers.get("origin"), "https://riri6-staging.pages.dev");
    assert.equal(forwarded[0].headers.get("cookie"), "session-cookie");
    assert.equal(forwarded[0].headers.get("x-csrf-token"), "test-csrf-token");
    assert.equal(forwarded[0].method, "POST");

    const businessResponse = await onRequest({
      request: new Request("https://riri6-staging.pages.dev/api/projects", { headers: { accept: "application/json" } })
    });
    assert.equal(businessResponse.status, 200);
    assert.equal(new URL(forwarded[1].url).hostname, "riri-ai-business-os-6-staging.udaandigitalstudio533.workers.dev");
    assert.equal(new URL(forwarded[1].url).pathname, "/api/projects");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Pages API proxy rejects insecure requests", async () => {
  const { onRequest } = await import(pathToFileURL(resolve("preview-site/functions/api/[[path]].js")).href);
  const response = await onRequest({ request: new Request("http://riri6-staging.pages.dev/api/owner/summary") });
  assert.equal(response.status, 400);
});
