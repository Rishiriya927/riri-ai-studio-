# RiRi 6.0 — API Contract Draft (Frontend-Derived)

**Status:** Draft derived from frontend call sites on `riri-6.0-development`.  
**Important:** This is not a verified Worker implementation contract. Confirm each request and response against the actual Worker source before reusing or changing endpoints.

## Common response convention observed

The frontend expects JSON responses with an `ok` boolean. On failure it reads `error`. Successful responses are expected to include endpoint-specific fields below.

Studio-authenticated requests send `X-Studio-Pass`. Owner requests send `X-Owner-Pass`. These are legacy pass-header conventions; RiRi 6.0 should replace or wrap them with a reviewed authentication/session model rather than blindly copying them.

## Observed routes and payloads

### `POST /api/image`

**Auth header:** `X-Studio-Pass`  
**Request JSON:**
- `promptText: string`
- `ratio: string`
- `duration: number`

**Frontend expects success:**
- `ok: true`
- `imageDataUrl: string`

### `POST /api/video`

**Auth header:** `X-Studio-Pass`  
**Request JSON:**
- `promptText: string`
- `ratio: string`
- `duration: number`
- `image: string` (data URL generated from a PNG/JPEG/WebP reference image)

**Frontend constraints:** reference image must be PNG, JPEG or WebP and no larger than 6 MiB.

**Frontend expects success:**
- `ok: true`
- `projectId: string`

### `GET /api/video/status?id={projectId}`

**Auth header:** `X-Studio-Pass`  
**Frontend expects:**
- `ok: true`
- `status: string`
- When status is `complete`: `videoUrl: string`
- On terminal failure: optional `error: string`

The current page polls every 6 seconds for up to 12 minutes. Recognized terminal failure values include `error`, `failed`, `canceled`, and `cancelled`.

### `POST /api/audio`

**Auth header:** `X-Studio-Pass`  
**Request JSON:**
- `text: string`
- `character: string`
- `voiceId: string`
- `speakingRate: number`

**Frontend expects success:**
- `ok: true`
- `audioDataUrl: string` (preferred), or `audioUrl: string` (legacy fallback)
- Audio data URL must begin with `data:audio/`.

### `GET /api/magichour-account`

**Auth header:** `X-Studio-Pass`  
**Frontend optionally reads:**
- `credits`
- `tier`

### `GET /api/owner/summary`

**Auth header:** `X-Owner-Pass`  
**Frontend reads:**
- `todayGenerationRequests`
- `recentEventCounts.image`
- `recentEventCounts.video`
- `recentEventCounts.audio`
- `recentEventCounts.failedAuth`
- `recentEvents[]` with `time`, `type`, `route`
- `date`

### `GET /api/owner/baxter-wallet`

**Auth header:** `X-Owner-Pass`  
**Frontend reads:**
- `internalCredits`
- `generationCount`
- `successfulJobs`
- `failedJobs`
- `totalProviderCostINR`
- `entries[]` with `createdAt`, `type`, `status`, `provider`, `providerCostINR`, `description`

### `POST /api/owner/baxter-wallet/record`

**Auth header:** `X-Owner-Pass`  
**Request JSON:**
- `type: string`
- `status: string`
- `provider: string`
- `providerCostINR: number` (frontend validates non-negative finite number)
- `description: string`

**Frontend expects success:** `ok: true`.

## 6.0 contract requirements before implementation

- Use a versioned API namespace, e.g. `/api/v1`, for new 6.0 routes.
- Define JSON schemas for every request and response; reject unknown or invalid values where appropriate.
- Return consistent errors with safe public messages and stable error codes; never expose secrets or provider stack traces.
- Enforce authorization server-side for every route. Owner-only routes must not be accessible with ordinary user credentials.
- Add request size limits, content-type checks, CORS allowlists, rate limits and abuse controls.
- Use idempotency keys for billable generation submissions to prevent duplicate charges/jobs.
- Model generation as a durable job with explicit states, timestamps, provider reference, retry policy and sanitized failure details.
- Track provider costs separately from internal RiRi credits. Use an append-only ledger for credit movements; do not infer a financial ledger from best-effort KV event counters.
- Keep provider API credentials in Worker secrets, never in browser code or Git.
- Add automated contract tests for success, validation failure, missing/invalid authentication, unauthorized owner access, provider failure, timeout and malformed upstream responses.

## Verification still required

- Locate and inspect the deployed Worker source.
- Verify route methods, exact payload names, status codes and response shapes.
- Verify actual auth implementation and secret names without exposing secret values.
- Verify storage writes and consistency guarantees.
- Run staging-only smoke tests against a separate 6.0 Worker.
- Do not test by changing or redeploying the existing Production Worker.
