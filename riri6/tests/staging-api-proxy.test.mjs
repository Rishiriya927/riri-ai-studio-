import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

test("Pages API proxy forwards same-origin authentication requests to staging Worker", async () => {
  const { onRequest } = await import(pathToFileURL(resolve("preview-site/functions/api/[[path]].js")).href);
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async request => {
    forwarded = request;
    return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const request = new Request("https://riri6-staging.pages.dev/api/auth/login/complete?source=studio", {
      method: "POST",
      headers: { origin: "https://riri6-staging.pages.dev", cookie: "csrf-cookie", "content-type": "application/json" },
      body: '{"code":"123456"}',
    });
    const response = await onRequest({ request });
    assert.equal(response.status, 200);
    assert.equal(new URL(forwarded.url).hostname, "riri-ai-business-os-6-staging.udaandigitalstudio533.workers.dev");
    assert.equal(new URL(forwarded.url).pathname, "/api/auth/login/complete");
    assert.equal(forwarded.headers.get("origin"), "https://riri6-staging.pages.dev");
    assert.equal(forwarded.headers.get("cookie"), "csrf-cookie");
    assert.equal(forwarded.method, "POST");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Pages API proxy rejects insecure requests", async () => {
  const { onRequest } = await import(pathToFileURL(resolve("preview-site/functions/api/[[path]].js")).href);
  const response = await onRequest({ request: new Request("http://riri6-staging.pages.dev/api/owner/summary") });
  assert.equal(response.status, 400);
});
