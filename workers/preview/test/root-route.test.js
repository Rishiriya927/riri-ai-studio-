import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("Preview Control Center is served at the root without exposing secrets", async () => {
  const response = await worker.fetch(
    new Request("https://preview.example/"),
    { RIRI6_APP_ORIGIN: "https://riri6-staging.pages.dev" }
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/i);
  assert.match(response.headers.get("content-security-policy") || "", /default-src 'none'/);
  const html = await response.text();
  assert.match(html, /RiRi AI Studio 6\.0/);
  assert.match(html, /href="\/health"/);
  assert.match(html, /href="\/api\/agents\/catalog"/);
  assert.doesNotMatch(html, /OWNER_ID|READ_TOKEN|API_KEY|password/i);
});

test("unknown Preview API paths remain 404", async () => {
  const response = await worker.fetch(
    new Request("https://preview.example/not-a-route"),
    { RIRI6_APP_ORIGIN: "https://riri6-staging.pages.dev" }
  );
  assert.equal(response.status, 404);
});
