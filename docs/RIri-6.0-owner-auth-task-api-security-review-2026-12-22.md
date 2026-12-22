# RiRi 6.0 Owner Auth and Agent Task API Security Review — 2026-12-22

## Scope
Read-only review of:
- `workers/preview/src/auth/owner-auth.js`
- `workers/preview/src/agents/task-api.js`
- `workers/preview/src/agents/task-queue.js`
- `workers/preview/src/auth/login-rate-limiter-do.js`
- `workers/preview/src/auth/login-policy.js`
- `workers/preview/wrangler.toml`
- `workers/preview/migrations/0003_project_owners.sql`

No source files, secrets, Worker deployments, migrations, or D1 rows were changed during this review.

## Positive controls verified in source
- Password verification uses the dedicated PBKDF2 helper.
- Login requests require the configured exact Origin and bounded JSON body.
- Login throttling uses a Durable Object and a server-side HMAC-derived opaque owner key; the raw owner identifier is not used as the DO name.
- Session tokens are stored as digests and cookies are Secure/HttpOnly.
- Task submission requires an owner session, exact configured Origin, bounded request body, strict task validation, project authorization, and an enabled registry entry.
- Queue submission batches task, workflow, and audit inserts.
- Idempotency keys are SHA-256 scoped by owner before insertion.
- Agent execution is not invoked by the task API.

## Findings requiring resolution before live use

### High — Cross-site cookie reliability and security model
The current cookie is a `__Host-` cookie with `SameSite=None; Secure`, because the frontend origin is GitHub Pages and the API is on workers.dev. Modern browsers and mobile webviews may block or partition third-party cookies. This can make login appear successful while later authenticated task calls fail. Do not treat the current cross-site cookie arrangement as production-ready. Preferred resolution: put the preview frontend and API behind a same-site custom domain (or a same-origin Pages/Worker proxy) and use `SameSite=Lax` or `Strict` where compatible. Test on Android Chrome and the actual ChatGPT/browser environment before enabling tasks.

### High — Project ownership migration is a hard dependency
`task-api.js` queries `project_owners`, but migration `0003_project_owners.sql` is review-only and has not been applied. Project-scoped task submissions will fail closed with 503 until the migration is reviewed and approved. Do not bypass project authorization or apply the migration without explicit approval and backup/rollback review.

### Medium — Task API integration tests are missing
There is an owner-auth test file, but no `workers/preview/test/task-api.test.js` was found. Add tests for unauthenticated rejection, disallowed origin, missing ownership mapping, denied project, enabled/disabled agent, idempotency replay, task status owner isolation, malformed task IDs, and D1 failure fail-closed behavior before wiring dispatcher execution.

### Medium — Durable Object endpoint trust boundary
The DO validates request shape and key format but does not authenticate its caller. It is currently only bound internally to the Worker and not exposed as a public route. Preserve that boundary: do not add a direct public route or service binding to untrusted callers. Consider a per-deployment internal capability/signature if the DO gains additional callers.

### Medium — Rate-limit behavior and abuse controls
The five-failure / fifteen-minute lockout is persisted atomically per owner key. Because the owner identifier is a single configured account, this is a shared owner lockout. Ensure an operational recovery path exists before enabling login publicly; otherwise a sustained attack can lock out the only owner. Consider additional edge-level abuse controls without exposing account existence.

### Medium — MFA is not enforced
Session responses expose the `mfaVerified` state, but login currently creates sessions with the default false value and no MFA challenge is implemented. Do not describe this as MFA-protected authentication. Decide whether MFA is required before deployment; if required, implement it before allowing sensitive agent actions.

## Safe next steps
1. Add the missing task API integration tests using mocked D1/session boundaries.
2. Resolve same-site cookie architecture and verify browser behavior.
3. Review and approve migration 0003 separately; then run staging-only migration and verify ownership constraints.
4. Add an explicit authenticated, owner-only dispatcher control with bounded concurrency and approval checks.
5. Keep all seven agents disabled until the above checks pass and the QA model is live-tested.
6. Never deploy or apply migration without explicit user approval.

## Status
Static source review only. No live login, cookie, D1 migration, model inference, or task-dispatch test was performed.
