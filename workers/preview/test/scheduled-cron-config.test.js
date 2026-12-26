import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

test("preview worker has a frequent five-minute background scheduler", () => {
  assert.match(config, /\[triggers\]\s*crons\s*=\s*\["\*\/5 \* \* \* \*"]/m);
});

test("scheduled agent execution remains explicitly opt-in", () => {
  assert.doesNotMatch(config, /AGENT_SCHEDULED_EXECUTION_ENABLED\s*=\s*"true"/);
  assert.doesNotMatch(config, /AGENT_READONLY_EXECUTION_ENABLED\s*=\s*"true"/);
});
