# RiRi 6.0 Fast-Track Execution

## Scope and release target

This is an execution plan for the isolated `riri-6.0-development` branch. It does not authorize changes to `main`, the RiRi 5.0 frontend, the production Worker `riri-ai-backend`, production secrets, bindings, or stored data.

A 21–28 day preview is an aggressive planning target, not a delivery guarantee. The schedule depends on access to the current backend source, a separately configured 6.0 Cloudflare environment, and successful provider tests.

## Verified starting point

- The branch currently has a single-page frontend at `index.html`; its document title is still `RiRi AI Studio 5.0`.
- The frontend defaults to the production Worker URL. It must not be used for 6.0 testing until a separate 6.0 backend URL is configured.
- The frontend currently calls these backend routes:
  - `GET /api/video/status?id=...`
  - `POST /api/image`
  - `POST /api/video`
  - `POST /api/audio`
  - `GET /api/magichour-account`
  - `GET /api/owner/summary`
  - `GET /api/owner/baxter-wallet`
  - `POST /api/owner/baxter-wallet/record`
- Story, scene, and character state currently uses browser `localStorage`.
- The branch does not currently contain `package.json`, `wrangler.toml`, `worker.js`, `src/index.js`, or the checked `.github/workflows/deploy.yml` path.
- The frontend includes Music Studio handoff/import behavior; native music generation is not verified.
- Final MP4 editing/clip assembly is not connected in the current frontend.

## Fast-track sequence

### Gate 0 — Protect production and establish the source of truth
1. Keep all work on `riri-6.0-development`.
2. Obtain and inspect the current Worker source and its route/provider contracts without changing the production Worker.
3. Record required environment variables and bindings by name only; never copy secret values into Git.
4. Confirm a separate 6.0 Worker name, preview URL, and development credentials before connecting the frontend.

### Phase A — Lean preview foundation (minimum required)
1. Create an isolated 6.0 Worker project and deployment configuration.
2. Add a health endpoint and automated smoke test.
3. Add minimal owner login, deny-by-default protection for critical owner APIs, and essential action-scoped approval checks.
4. Add a separate persistence design and migration plan; select the database only after checking current Cloudflare account capabilities and data requirements.
5. Add preview-only environment configuration and a repeatable deployment workflow.
6. Defer Authenticator App TOTP/MFA enrollment, granular role administration and live dashboard/advanced observability until after core agents are working.

### Phase B — Production workflow
1. Move project, story, character, and scene persistence behind authenticated APIs.
2. Implement and test image, video, and audio provider adapters against the existing frontend contracts.
3. Add job status, failure reporting, retry limits, and usage metering.
4. Connect the Music Studio provider handoff/import flow and selectable voice configuration only after provider behavior is verified.

### Phase C — Agent-first Business OS (highest priority)
1. Complete agent registry, task orchestration, dispatcher, task status, retries, recovery and agent-to-agent workflow.
2. Add specialist AI agents and connect them through the provider gateway.
3. Keep essential audit logs and approval gates for external/paid actions.
4. Add YouTube/social publishing preparation with human approval.
5. Defer TOTP/MFA enrollment, advanced role administration, live dashboard and advanced observability until after the core agent suite is operational.
6. Run end-to-end tests for the core agent workflows.

### Phase D — Release readiness
1. Run automated checks and documented manual tests.
2. Verify that all frontend requests target the 6.0 Worker.
3. Verify no production resource or secret was changed.
4. Publish a preview link only after a successful isolated deployment.

## Immediate blocker

The 6.0 branch currently has no Worker source or deployment configuration, while the frontend still points at the RiRi 5.0 production Worker. The next implementation step is to inspect the existing Worker source and reproduce only the required API contracts in a new isolated 6.0 Worker. Do not point the 6.0 frontend at production as a shortcut.

## Completion rule

Do not mark a phase complete based on file creation alone. Record the commit, test result, and preview verification for each completed checkpoint.
