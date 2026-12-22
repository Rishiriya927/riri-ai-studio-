# RiRi 6.0 QA Agent — first model adapter — 2026-12-22

## Implemented

- Added `workers/preview/src/agents/qa-agent.js`.
- Uses Cloudflare Workers AI binding with `@cf/zai-org/glm-4.7-flash`.
- Accepts a bounded task objective and JSON input.
- Requests a structured JSON QA review: summary, risks, checks, and open questions.
- Bounds returned strings and arrays before returning them to the caller.
- Explicitly marks output as `analysis_only` and `testsExecuted: false`.
- Does not execute code, inspect repositories, call tools, change files, deploy, or perform external side effects.
- Added unit tests with a mocked AI binding.
- Added `[ai] binding = "AI"` to the isolated preview Worker Wrangler configuration.

## Current status

This is the first model adapter, not an end-to-end autonomous agent. The task queue still requires an authenticated owner route and a dispatcher/lease mechanism before tasks can reach this adapter. The AI binding and Durable Object config are committed but not deployed. No inference was run against the live Cloudflare account, so model availability, account enablement, and actual usage charges remain unverified.

## Safety and next integration

- Do not expose this adapter as a public route.
- Invoke only from an authenticated, bounded dispatcher.
- Record model ID, task ID, execution state, and result metadata in the audit trail.
- Apply a per-task token/output cap and owner-configurable spend ceiling before production use.
- Next: implement a narrow QA task runner behind owner-authenticated task dispatch, then verify one real inference on the preview Worker after owner approval to deploy the isolated preview config.


## Additional hardening (2026-12-22)

- Task objective and input are explicitly treated as untrusted data in the model prompt; embedded instructions cannot override the QA role or safety rules.
- Model response parsing now rejects incorrect field types and invalid array members rather than silently coercing malformed values.
- Output remains bounded and explicitly marked `analysis_only`; `testsExecuted` is always false.
- Added regression tests for prompt-injection content and malformed structured model responses.
- This is still a model adapter only. Live model availability and inference have not been verified, and no task execution route is enabled.


## QA input contract hardening (2026-12-22)

- QA model adapter now accepts only the declared fields: `changedFiles`, `testOutput`, and `acceptanceCriteria`.
- Each field has type, item-count, per-item length, and serialized byte limits. Unknown fields and oversized values are rejected before model inference; input is no longer silently truncated.
- Dispatcher test fixtures now use the same declared QA input contract.
- Registry description now accurately states that the current QA agent analyzes supplied context and proposes checks; it does not claim to run tests.
- Latest CI run: 79/79 passed.
