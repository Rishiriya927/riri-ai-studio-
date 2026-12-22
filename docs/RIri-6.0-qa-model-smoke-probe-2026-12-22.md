# RiRi 6.0 QA Model Smoke Probe — 2026-12-22

## Purpose

Added `workers/preview/src/agents/qa-model-probe.js` with an explicit operator-invoked smoke probe for the preview Cloudflare Workers AI binding.

## Behavior

- Sends only a fixed synthetic QA task; it does not include user or project data.
- Calls the existing QA analysis adapter and validates its structured response.
- Returns a minimal diagnostic: model identifier, analysis-only status, checks returned, and duration.
- Fails closed if the AI binding is unavailable or the model response is invalid.
- Never reports that automated tests were executed.

## Safety boundary

- The probe is not imported by the Worker router.
- It is not called on Worker startup and has no public HTTP endpoint.
- It has not been run against a live Cloudflare AI binding.
- No deployment, inference request, D1 write, secret creation, or provider spend was performed as part of this change.
- An operator should invoke it only after the preview deployment and AI binding are explicitly approved and configured.

## Tests

Unit tests use a mocked AI binding to verify successful structured output, unavailable binding behavior, and invalid response handling. These tests do not prove that the selected model is enabled in the user's Cloudflare account.
