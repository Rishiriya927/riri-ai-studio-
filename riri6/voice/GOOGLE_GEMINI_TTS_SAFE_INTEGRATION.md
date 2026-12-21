# RiRi 6.0 Google Gemini TTS — Safe Integration Plan

Status: design contract only. This document does not enable speech generation or make provider requests.

## Current implementation

- Google service-account OAuth and the Google voice catalogue proxy are implemented in the development API Worker.
- Audio Studio can search the Google voice catalogue, load additional pages, select a voice, and save the selection metadata.
- `POST /api/audio-generation/preflight` checks the project, language, saved voice selection, and text length. It intentionally returns `canGenerate: false`.
- The shared audio-generation package validates requests, explicit provider selection, supported languages, maximum cost, output format, idempotency keys, and job-state transitions.
- No Google TTS generation adapter is connected. Do not interpret a successful catalogue search or preflight as proof that speech generation is available.

## Non-negotiable safety gates

1. Keep all work on `riri-6.0-development`. Do not merge to `main`, deploy the production Worker, or modify RiRi 5.0.
2. Never expose service-account credentials, OAuth access tokens, provider responses containing secrets, or generated audio URLs in browser code or logs.
3. Keep generation disabled by default. A catalogue request and a preflight request must never submit billable speech generation.
4. Before enabling a generation adapter, require an owner-controlled, per-request approval that explicitly identifies project, provider, model, voice, language, output format, text length, estimated cost, currency, and a hard maximum cost.
5. Reject requests if the estimate is unavailable, exceeds the approved maximum, currency differs, the voice/provider selection changed after approval, or the approval is expired/reused.
6. Enforce idempotency server-side. A retry with the same key and same request must not create a second billable provider request; a reused key with different content must fail.
7. Never silently fall back to another provider or model.
8. Store generated audio as a private R2 asset, record metadata in D1, and return only an authenticated asset reference. Do not expose public object URLs.
9. Persist an audit event for approval, provider submission, completion, failure, cancellation, and any cost reconciliation.
10. Add rate, text-size, duration, and per-project spend limits before enabling the provider adapter.

## Planned generation lifecycle

1. **Preflight (non-billable):** validate owner authentication, project, saved voice, provider, language, text size, model availability, output format, and configured cost policy.
2. **Estimate:** obtain a provider-supported estimate or a conservative documented price calculation. If neither is reliable, block generation rather than inventing a price.
3. **Approval:** show the exact request and estimate to the owner. Approval must be explicit and bound to a short-lived request fingerprint.
4. **Submit:** verify approval and spend limits again on the server, then make exactly one provider submission using the selected model and voice.
5. **Persist:** store provider job metadata and status without logging sensitive content or credentials.
6. **Retrieve:** fetch the completed audio through the provider's documented response flow, validate MIME type and byte size, then store it privately in R2.
7. **Complete:** write the D1 asset/job records, reconcile actual cost where available, and expose an authenticated playback/download route.
8. **Failure:** record a sanitized error code, do not retry automatically unless the provider documents safe idempotent retry semantics.

## Google Gemini TTS adapter contract

- Use the Gemini Platform API model selected by the owner (for example, `gemini-3.8-flash-tts` or `gemini-3.8-flash-lite-tts`) only after confirming current model availability and pricing.
- Authenticate server-to-server with the existing Google Cloud service-account OAuth flow and least-privilege Vertex AI permissions.
- Use the documented audio response modality and the selected catalogue voice ID. Treat provider response schema and audio encoding as untrusted until validated.
- Support English and Hindi only when the selected model and voice metadata confirm support.
- Normalize provider output to an explicitly selected supported format; do not relabel bytes as MP3/WAV without actual transcoding.
- Do not implement voice cloning, replication, or custom voice enrollment in this phase.

## Acceptance tests before activation

- Missing or expired owner approval blocks the provider call.
- A maximum-cost violation blocks the provider call.
- An unknown model, voice, language, or output format blocks the provider call.
- Same idempotency key and identical payload produces at most one provider submission.
- Same idempotency key with different payload is rejected.
- Provider errors are sanitized and no credentials appear in logs or responses.
- Oversized, malformed, or unexpected audio responses are rejected.
- Audio is private in R2 and cannot be fetched without owner authorization.
- Tests prove that catalogue search, preflight, and readiness checks make zero TTS generation calls.
- CI passes on the development branch before any preview testing with real credentials.

## Activation status

**Disabled.** No provider generation calls are made by this plan. Google TTS is a paid service; configure development-only credentials and enable generation only after the owner explicitly approves the budget and the implementation passes the acceptance tests.
