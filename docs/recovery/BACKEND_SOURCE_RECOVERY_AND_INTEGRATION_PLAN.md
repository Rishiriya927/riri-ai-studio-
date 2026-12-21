# RiRi 6.0 — Backend Source Recovery & Integration Plan

**Repository:** `Rishiriya927/riri-ai-studio-`  
**Target branch:** `riri-6.0-development`  
**Status:** Recovery and integration plan only. No source has been recovered, imported, or deployed by this document.

## 1. Purpose

Recover the authoritative source and configuration for the existing RiRi backend, establish what is actually running, and prepare a safe path to develop RiRi 6.0 without changing the current Production Worker.

This plan is deliberately evidence-driven. Frontend call sites and earlier architecture drafts are not proof of backend implementation.

## 2. Non-negotiable safety boundaries

- Do all GitHub changes on `riri-6.0-development`.
- Never modify the repository's `main` branch.
- Never edit, redeploy, delete, rename, or change bindings/secrets on Production Worker `riri-ai-backend`.
- Do not copy production secrets, tokens, customer data, or private media into GitHub or development.
- Do not assume a similarly named Worker, database, KV namespace, queue, or bucket is safe to use.
- Any new 6.0 backend must use separately named development resources and credentials.
- Stop and ask for clarification if the source's ownership or environment cannot be established.

## 3. Evidence already available

The current frontend audit documents these observed facts:
- The frontend points to `https://riri-ai-backend.udaandigitalstudio533.workers.dev`.
- It sends `X-Studio-Pass` and `X-Owner-Pass` headers.
- Frontend call sites reference image, video, audio, provider-account, owner-summary, and owner-wallet routes.
- Browser-side storage holds multiple creative records, and the existing browser backup does not cover all identified stores.
- Common backend source/config paths checked in the repository were not found.

These facts describe the inspected frontend and repository paths only. They do not verify the live Worker source, its current route behavior, or its production bindings.

## 4. Source recovery options

Use the first available authoritative source:

### Option A — GitHub source already exists elsewhere
1. Identify the exact repository, branch, and directory containing the Worker source.
2. Confirm the repository is owned/authorized for this RiRi project.
3. Inspect commit history and deployment configuration.
4. Copy only reviewed source/config files into the 6.0 development branch.
5. Preserve attribution and source commit reference in a recovery note.

### Option B — Export from the Cloudflare dashboard
1. The owner opens the existing Worker in Cloudflare.
2. Use the dashboard's supported source-view/export workflow for the Worker.
3. Export source and non-secret configuration only.
4. Do not export or share secret values, tokens, private keys, account identifiers, or production data.
5. If the dashboard cannot export a complete source package, capture the source files individually and include the entry point and module structure.

### Option C — Local project files
1. Locate the exact local Worker project directory.
2. Confirm its origin and whether it matches the deployed Worker.
3. Review Git status and commit history if it is a Git repository.
4. Remove local secret files and private data before sharing or committing.
5. Record the source revision and any uncommitted differences.

Do not reconstruct a backend from frontend route names or invent missing provider logic.

## 5. Safe source package contents

Potentially useful files, if they exist:
- Worker entry point and imported modules.
- Route handlers and domain services.
- Shared request/response schemas.
- Non-secret configuration templates.
- Package manifest and lockfile.
- Build scripts and test configuration.
- Migration files and schema definitions.
- Development-only examples and documentation.

Exclude:
- `.dev.vars` and any file containing secret values.
- API keys, access tokens, cookies, passwords, private certificates, and service credentials.
- Production database dumps, KV exports, customer records, and private media.
- Local machine caches and build artifacts unless specifically required for reproducibility.

Before adding recovered files, scan for credential-like values and review the package contents.

## 6. Recovery manifest

For every recovered file, record:
- Relative path.
- Source repository/branch or export origin.
- Source commit or export date, where known.
- Whether the file contains configuration or environment-specific assumptions.
- Secret scan outcome.
- Review status.
- Any edits made after recovery.

Create a manifest such as `docs/recovery/BACKEND_SOURCE_RECOVERY_MANIFEST.md`. Do not record secret values in the manifest.

## 7. Reconciliation after recovery

Compare the recovered source with the observed frontend call sites:
- Route path and HTTP method.
- Request body and query parameters.
- Authentication headers/session behavior.
- Response schema and error shape.
- Asynchronous job lifecycle and polling behavior.
- Provider integrations and model identifiers.
- Credit/accounting behavior.
- Owner-only route authorization.
- Storage and database dependencies.

Mark each item as:
- Verified match.
- Mismatch.
- Backend-only route.
- Frontend-only route.
- Unknown / requires runtime test.

Do not silently change the existing frontend contract during recovery.

## 8. Security review

Before any code is reused:
- Trace authentication and authorization for every route.
- Confirm owner-only checks are enforced server-side.
- Inspect CORS, origin checks, and request validation.
- Inspect provider key access and secret handling.
- Check for arbitrary URL fetching and SSRF risks.
- Review upload limits, file validation, and object access controls.
- Review credit mutations, idempotency, and audit logging.
- Identify sensitive values accidentally embedded in source or history.
- Check dependency versions and known security risks.

A source export is untrusted until reviewed. Do not run unknown install or build scripts before inspection.

## 9. Development isolation

After source review, create or confirm separate 6.0 development resources:
- A separately named Worker/service.
- A development database and migration history.
- Development-only KV/cache namespaces if required.
- Development-only queues and object-storage buckets if required.
- Development-only provider credentials with strict test spend caps.
- Separate observability and logs.

The Production Worker and its resources remain untouched. Do not reuse production secrets or point development code at production data.

## 10. Integration sequence

1. Obtain the source package through an owner-controlled route.
2. Scan and inventory the package without executing it.
3. Add the source to a dedicated recovery area on `riri-6.0-development` after review.
4. Record provenance in the recovery manifest.
5. Reconcile routes and schemas with the frontend audit.
6. Add tests around existing behavior before refactoring.
7. Refactor into the proposed 6.0 modules incrementally.
8. Add database/queue/storage integrations only after isolated resources are verified.
9. Run unit, contract, authorization, migration, and end-to-end tests.
10. Document any intentional compatibility changes.
11. Keep all 6.0 work isolated; production cutover is a separate future approval and release process.

## 11. Stop conditions

Stop without importing or executing code if:
- Source origin or authorization is unclear.
- The package includes secrets or production data that cannot be safely separated.
- Source does not appear to correspond to the existing Worker.
- Required production configuration cannot be distinguished from development configuration.
- A proposed action would modify Production Worker `riri-ai-backend` or repository `main`.
- A migration could affect a non-development database.

## 12. Owner handoff checklist

When preparing a safe source export, provide only:
- Worker source files.
- Non-secret configuration structure.
- Package manifest and lockfile, if applicable.
- Existing migration/schema files, if safe.
- Source revision or export date.

Do not provide:
- Secret values or screenshots displaying secrets.
- Production data exports.
- Access tokens, passwords, or cookies.

## 13. Acceptance criteria

- Source provenance is recorded and reviewable.
- Secret scan and manual security review are completed.
- Frontend/backend route contract differences are documented.
- Development resources are proven separate from production.
- Tests reproduce the recovered behavior using mocks or isolated resources.
- No changes have been made to `main` or Production Worker `riri-ai-backend`.

## 14. Explicit boundaries

This document is a plan, not a source recovery. It does not claim that the Worker source has been found or exported, and it does not authorize production access or deployment. The actual Worker source and runtime configuration remain unverified. All implementation must remain on `riri-6.0-development`.
