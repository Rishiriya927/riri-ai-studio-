# RiRi 6.0 Step 6 — Owner Approval and Security Permissions

Date: 2026-12-23
Branch: riri-6.0-development
Status: IN PROGRESS — policy foundations exist; end-to-end owner authorization is not yet complete.

## Roadmap objective

Implement owner approval and security permissions so agents can perform bounded internal work autonomously but cannot perform protected actions without an authenticated, action-scoped owner decision.

## Existing implementation verified in source

- `packages/security/src/approval-policy.ts` classifies spending, publishing, outreach, finance, permission changes, and production deployments as requiring owner approval.
- `packages/approval-policy/src/index.ts` checks protected action kinds, external side effects, and budget overruns; it validates basic decision-record fields.
- `POST /api/approvals`, `GET /api/approvals`, and `POST /api/approvals/:id/decision` exist in the API Worker.
- Approval requests and decisions are written to `audit_logs`; decisions use a conditional update from pending to a terminal state.
- Owner session primitives exist: token digesting, D1 session lookup/revocation, and session issuance. Session issuance creates an unverified-MFA session and is only a primitive.
- `AUTONOMY_POLICY.md` documents safe internal work and protected actions.

## Security gaps that block Step 6 acceptance

1. **No integrated owner identity:** API Worker routes still use the development `OWNER_API_TOKEN` bearer guard. Owner-session verification is not wired into the request-authentication path.
2. **Hard-coded audit actor:** approval creation/decision records use the literal actor `owner-token`; this is not a server-verified owner identity.
3. **No complete credential/MFA login:** credential and MFA verifier interfaces are contracts only. Do not trust owner IDs or MFA flags supplied by browser requests.
4. **Approval is not yet execution-bound:** the approval endpoints record decisions, but there is no demonstrated dispatcher gate that consumes a valid, unexpired, exact-action approval immediately before executing a protected action.
5. **No complete role/permission enforcement:** there is no verified role-based permission matrix and route-level authorization policy covering owner, admin, agent, and read-only access.
6. **Sensitive routes still need a route-by-route authorization audit:** verify that audit logs, media, client/channel data, provider operations, task endpoints, and approval routes all require the correct authenticated principal and permission.
7. **No end-to-end security evidence:** unit tests and mocked D1 tests do not prove deployed Worker authentication, approval enforcement, or audit attribution.

## Required implementation sequence

1. Define a server-trusted principal contract and explicit permission matrix. Deny by default.
2. Integrate owner credential verification, MFA challenge verification, secure session issuance/validation, expiry, revocation, and logout. Never accept identity or MFA status from request JSON.
3. Replace hard-coded audit actor values with the verified principal ID.
4. Add action-scoped approval records: exact action, target/resource, canonical request fingerprint, budget/currency where applicable, expiry, requester, approver, decision, and consumed timestamp.
5. Add a server-side execution gate that fails closed and atomically consumes approval before any protected side effect. A rejected, expired, mismatched, replayed, or already-consumed approval must block execution.
6. Enforce role/permission checks on every API route; add negative tests for missing permission and cross-project access.
7. Add security tests for unauthenticated, invalid, expired, revoked, non-MFA, wrong-role, replay, expiry, target mismatch, budget overrun, and audit attribution cases.
8. Run typecheck, validation, unit tests, staging dry-run, then isolated staging end-to-end tests after the owner explicitly configures secrets. No production deployment.

## Acceptance criteria

Step 6 is complete only when all of the following are evidenced:

- Authenticated owner identity comes from server-verified credentials and a valid session, not request fields or a shared development token.
- MFA is verified server-side before privileged owner operations.
- Each role has least-privilege permissions; unknown roles/actions fail closed.
- All protected actions are blocked until a valid owner approval is recorded for that exact action and target.
- Approval is single-use, time-limited, budget-bounded where relevant, and replay-resistant.
- Audit entries identify the verified actor and capture request, decision, and execution outcome.
- Automated negative and positive tests pass, followed by isolated staging verification.
- RiRi 5.0, production Worker, production D1/R2, and `main` remain untouched.

## Safety boundary

This document is a development assessment and acceptance contract. It does not authorize production changes, secret changes, destructive migrations, staging deployment, or PR merge. Keep all implementation on `riri-6.0-development`.
