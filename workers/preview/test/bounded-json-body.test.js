import test from "node:test";
import assert from "node:assert/strict";
import { readBoundedJsonRequest } from "../src/http/body.js";

test("parses bounded JSON objects", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hello: "world" })
  });
  assert.deepEqual(await readBoundedJsonRequest(request, 100), { hello: "world" });
});

test("rejects non-JSON, arrays, malformed JSON, and declared oversized bodies", async () => {
  const plain = new Request("https://example.test", {
    method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}"
  });
  assert.equal(await readBoundedJsonRequest(plain, 100), null);

  const array = new Request("https://example.test", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "[]"
  });
  assert.equal(await readBoundedJsonRequest(array, 100), null);

  const malformed = new Request("https://example.test", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{"
  });
  assert.equal(await readBoundedJsonRequest(malformed, 100), null);

  const oversized = new Request("https://example.test", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": "1000" },
    body: "{}"
  });
  assert.equal(await readBoundedJsonRequest(oversized, 10), null);
});

test("rejects a streamed body as soon as its byte limit is exceeded", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"value":"' + "x".repeat(80)));
      controller.enqueue(new TextEncoder().encode('"}'));
      controller.close();
    }
  });
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: stream,
    duplex: "half"
  });
  assert.equal(await readBoundedJsonRequest(request, 20), null);
});


test("accepts JSON with parameters but rejects JSON-like media types", async () => {
  const withCharset = new Request("https://example.test", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: '{"safe":true}'
  });
  assert.deepEqual(await readBoundedJsonRequest(withCharset, 100), { safe: true });

  for (const contentType of ["application/jsonp", "application/json-seq", "text/application/json"]) {
    const request = new Request("https://example.test", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: '{"safe":true}'
    });
    assert.equal(await readBoundedJsonRequest(request, 100), null, contentType);
  }
});
