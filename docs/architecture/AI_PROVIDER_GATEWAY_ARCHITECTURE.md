# RiRi 6.0 — AI Provider Gateway Architecture

**Branch:** `riri-6.0-development`  
**Status:** Architecture proposal only. No provider has been connected, no credential has been added, and no live generation request has been made.

## 1. Purpose

The Provider Gateway is the controlled server-side boundary between RiRi 6.0 workflows and external AI providers. It should normalize provider differences while preserving provider-specific capabilities, costs, limits, job states, and errors.

The gateway must not imply that a provider is available or configured until its credentials, API access, terms, and staging behavior have been verified.

## 2. Supported capability families

Use capability-based routing rather than hardcoding a single provider per feature.

- **LLM / text:** script drafting, summarization, translation, metadata, planning, structured extraction.
- **Image:** text-to-image, image editing, reference-image generation where supported.
- **Video:** text-to-video, image-to-video, video extension/editing where supported.
- **Audio / speech:** text-to-speech, speech-to-text, voice transformation where authorized.
- **Music:** music and instrumental generation where supported by a provider's actual API.
- **Embeddings / moderation:** semantic retrieval and content-safety checks where required.

A provider may support only a subset. Never advertise a capability solely because a website UI supports it; verify API availability and account entitlements.

## 3. Logical architecture

1. Agent or workflow step requests a capability using a normalized task schema.
2. Backend authenticates the user and checks project scope, permissions, approval, and budget.
3. Gateway selects an enabled provider adapter from an explicit routing policy.
4. Adapter validates provider-specific inputs and maps them to the provider API.
5. Credential is retrieved server-side from a secret store.
6. Gateway submits the request with an idempotency key where supported.
7. Adapter normalizes the response to a RiRi job state and provider reference.
8. Job tracker polls or receives callbacks according to the provider's documented contract.
9. Completed output is validated and stored in approved media storage.
10. Usage and provider cost are recorded separately from internal RiRi credits.

## 4. Normalized request contract

Proposed internal request fields:

- `requestId`: unique correlation ID.
- `capability`: text, image, video, speech, music, embedding, or moderation.
- `operation`: capability-specific operation.
- `model`: optional requested model identifier.
- `prompt`: user-approved text prompt or structured prompt reference.
- `inputAssets[]`: authorized asset IDs, not arbitrary untrusted URLs.
- `parameters`: validated operation-specific values such as aspect ratio, duration, resolution, language, or voice profile.
- `projectId`: optional authorized project reference.
- `idempotencyKey`: stable key for safe retry.
- `budgetPolicy`: internal policy reference, not client-authoritative limits.

The gateway must reject unsupported fields and validate values against the selected adapter's capability schema.

## 5. Normalized response contract

Return a stable RiRi representation:

- `jobId`
- `providerId`
- `providerJobId` (when supplied)
- `capability`
- `status`: queued, submitted, processing, succeeded, failed, canceled, or unknown
- `createdAt`, `updatedAt`
- `estimatedCost` (optional, with currency and estimate flag)
- `usage` (optional, provider-reported quantity/unit)
- `outputAssetIds[]` (only after verified output ingestion)
- `safeErrorCode` and `safeErrorMessage` (on failure)

Provider acceptance must map to submitted/queued, not succeeded. Unknown status must remain unknown rather than being guessed.

## 6. Provider adapter interface

Each adapter should implement a narrow typed interface:

- `capabilities()`: declare supported operations and constraints.
- `validateRequest(input)`: validate provider-specific requirements.
- `estimateCost(input)`: return a grounded estimate or explicitly unknown.
- `submit(input, idempotencyKey)`: submit a generation request.
- `getStatus(providerJobId)`: normalize provider job status.
- `cancel(providerJobId)`: cancel only when provider supports it.
- `fetchOutput(providerJobId)`: retrieve output using documented authenticated methods.
- `normalizeError(error)`: map errors to safe stable categories.

Adapters must not expose raw credentials or provider stack traces to agents or the browser.

## 7. Routing and fallback policy

Routing decisions may consider:
- Capability and operation support.
- User-selected provider/model preference.
- Resolution, duration, file-size, and format constraints.
- Verified account entitlements and regional availability.
- Current provider health and rate limits.
- Estimated cost and user budget.
- Latency requirements and queue capacity.

Fallback rules:
- Do not silently switch providers if doing so changes price, quality, data handling, or licensing expectations.
- Require user approval when fallback materially changes estimated cost or sends data to a different provider.
- Preserve the original provider error and record the selected fallback.
- Do not retry a billable request on another provider when the original outcome is unknown unless idempotency/reconciliation prevents duplicate charges.

## 8. Credentials and secret handling

- Store provider API keys only in the selected server-side secret manager.
- Use separate development and production credentials and accounts.
- Never place keys in frontend JavaScript, Git, prompts, logs, database records, or exported backups.
- Use least-privilege provider keys and rotate/revoke them through the provider's secure controls.
- Redact authorization headers and credential-like fields from errors.
- Do not request or store a provider password when an API key or OAuth flow is the supported integration.
- Do not copy Production credentials into the development environment.

## 9. Cost, credits, and usage

Keep three concepts distinct:
1. **RiRi internal credits:** the platform's own usage accounting.
2. **Provider-reported usage:** provider quantity, units, model, and usage reference.
3. **Provider monetary cost:** amount and currency, if reported or reliably calculated.

Requirements:
- Store monetary values as integer minor units with explicit currency.
- Record the source and timestamp of each price estimate.
- Mark missing or uncertain costs as unknown.
- Reserve internal credits before execution only when the feature is enabled and policy requires it.
- Capture/refund reservations idempotently after a verified outcome.
- Enforce per-task, per-user, and per-period spend limits before provider submission.
- Do not represent promotional/free web UI access as a guaranteed API entitlement.

## 10. Media ingestion and validation

- Accept only documented provider output formats and approved source locations.
- Validate MIME type, file size, duration, dimensions, and checksum.
- Download outputs through server-side provider adapters; do not trust arbitrary URLs supplied by model output.
- Store media in the approved object store and write metadata to the database.
- Apply malware scanning or content validation where appropriate and available.
- Use scoped, expiring asset access URLs.
- Preserve provider/model provenance and generation metadata without storing secrets.

## 11. Reliability and operational controls

- Apply per-provider rate limits, concurrency caps, timeouts, and circuit breakers.
- Use bounded retry policies with exponential backoff and jitter.
- Classify validation, authorization, rate-limit, timeout, provider, and unknown-outcome errors.
- Use idempotency and reconciliation before retrying requests with uncertain outcomes.
- Support webhook signature verification where callbacks are supported.
- Poll only within documented provider limits.
- Persist job state so processing can resume after Worker restarts.
- Track provider health from observed results; do not infer availability from an empty log window.

## 12. Data governance and user consent

Before sending user data to a provider:
- Identify which prompt, text, image, audio, or video data will be sent.
- Respect user consent, project permissions, and provider data-processing terms.
- Avoid sending unrelated project records or private account data.
- Disclose provider routing when it materially affects data handling.
- Define retention and deletion behavior for provider inputs and outputs.
- Do not use private user assets for model training unless the user has explicitly agreed and the provider's terms support the intended use.

## 13. Security and abuse controls

- Recheck user authorization at submission and status/output retrieval.
- Validate all inputs and enforce payload limits.
- Prevent server-side request forgery by restricting provider hosts and validating output URLs.
- Treat provider responses and model-generated URLs as untrusted.
- Enforce prompt/content safety policy before submission and validate outputs where required.
- Prevent agents from selecting disabled providers or overriding budget and approval rules.
- Record sanitized audit events for provider configuration changes and billable submissions.

## 14. Proposed database additions

After the core schema is approved, consider:
- `provider_catalog`: provider identity and enabled capability metadata.
- `provider_models`: model IDs and verified capability constraints.
- `provider_routes`: routing policy and priority.
- `provider_jobs`: provider job references and normalized lifecycle.
- `provider_usage`: provider-reported usage and cost records.
- `provider_health_events`: observed availability/error metrics.
- `provider_config_versions`: non-secret configuration history.

Secret values must remain outside the database and Git. Configuration rows should store secret references, not secret contents.

## 15. Verification checklist before enabling any provider

- [ ] Official API documentation and supported endpoints reviewed.
- [ ] API access confirmed for the user's account and region.
- [ ] Authentication method and required scopes verified.
- [ ] Request/response schema and output retrieval behavior tested in development.
- [ ] Pricing, billing units, and cancellation behavior confirmed.
- [ ] Rate limits, quotas, and retry guidance documented.
- [ ] Data retention and privacy terms reviewed.
- [ ] Development credentials stored securely and separately.
- [ ] Adapter contract tests pass with mocked responses.
- [ ] Staging smoke test passes without Production credentials or resources.

## 16. Initial implementation sequence

1. Build a provider-neutral TypeScript interface and schema validators.
2. Implement a mock adapter and deterministic contract tests.
3. Implement the normalized job lifecycle and persistence against isolated development resources.
4. Add one verified low-risk provider adapter after source/API review.
5. Add cost and usage reconciliation.
6. Add image/video/audio adapters incrementally, each with its own test suite.
7. Add routing and fallback only after single-provider paths are reliable.

## 17. Explicit boundaries

This is a design proposal. It does not claim that any named provider is connected, any API key is configured, or generation is working. The actual Worker source, database/queue/storage bindings, provider entitlements, and official API contracts must be verified before implementation. All implementation must remain on `riri-6.0-development`; do not modify `main` or the Production Worker `riri-ai-backend`.
