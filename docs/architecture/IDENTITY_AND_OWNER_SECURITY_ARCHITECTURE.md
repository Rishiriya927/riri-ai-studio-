# RiRi 6.0 — Identity, Roles, Login and Owner Security Architecture

**Branch:** `riri-6.0-development`  
**Status:** Architecture proposal only. No authentication provider, login flow, database, Worker, or production setting has been changed.

## 1. Objectives

RiRi 6.0 must provide secure account access, least-privilege permissions, reliable session handling, and a private owner administration area. Authorization must be enforced by the backend for every protected operation; hiding a button in the frontend is not security.

## 2. Identity model

### User profile

Use the proposed `users` table from `DB_SCHEMA_DRAFT.md` for application profile data:
- Stable internal user ID.
- Verified login identity reference from the selected identity provider.
- Email and display name, where supplied and verified.
- Account status: active, suspended, or deleted.
- Created and updated timestamps.

Do not treat an email address alone as proof of identity. Link the internal user record to the identity provider's immutable subject/user ID.

### Authentication provider decision

The actual identity provider has not been selected or verified. Before implementation, compare:
- Cloudflare Access (particularly suitable for a private owner/admin surface and controlled team access).
- A managed end-user identity provider that supports secure sessions, account recovery, MFA, and required user scale.
- A reviewed first-party authentication implementation only if the operational and security burden is acceptable.

Do not assume a Cloudflare Access service token or a shared passcode is an end-user login system. Select a provider based on the intended public-user and owner-only access requirements.

## 3. Roles and permission model

Proposed roles:
- **Owner:** full control over the RiRi account, billing/credit administration, user administration, security settings, and owner reports.
- **Admin:** limited operational administration explicitly granted by the Owner; cannot change ownership or owner credentials.
- **Creator:** create and manage content in projects they own or are explicitly assigned to.
- **Viewer:** read-only access to projects explicitly shared with them.

Permission rules:
1. Deny by default.
2. Grant only the minimum permissions required.
3. Check user status and role on the server for each protected route.
4. Verify project ownership or explicit membership for every project-scoped read/write.
5. Never accept a role, owner flag, or user ID from the client as authoritative.
6. Prevent users from assigning themselves elevated roles.
7. Record role grants/revocations in the audit log.

## 4. Login and session lifecycle

Expected flow after provider selection:
1. User opens the RiRi 6.0 login page.
2. Browser redirects to the trusted identity provider.
3. Provider authenticates the user and returns through a validated callback.
4. Backend validates issuer, audience, signature, expiry, state, and nonce as applicable to the provider's protocol.
5. Backend maps the verified provider subject to an internal user record.
6. Backend creates or establishes a secure session.
7. Frontend receives only the minimum session state needed to render the UI.

Session controls:
- Use Secure, HttpOnly, SameSite cookies where the chosen architecture supports cookie sessions.
- Protect state-changing cookie-authenticated requests against CSRF.
- Rotate session identifiers after authentication and privilege changes.
- Enforce idle and absolute session expiry.
- Revoke sessions after logout, account suspension, password/security reset, or suspected compromise.
- Do not store long-lived access tokens or provider secrets in localStorage.
- Never log session cookies, authorization headers, one-time codes, or refresh tokens.

## 5. Owner Security Dashboard

The Owner Security Dashboard must be accessible only after server-side owner authorization. Proposed panels:

### Account and access
- Active/suspended account counts.
- Recent login success/failure summaries.
- Recent session revocations.
- Role and permission changes.

### Security events
- Repeated failed authentication attempts.
- Denied owner-route access.
- Suspicious rate or location patterns only where lawful, proportionate, and supported by reliable signals.
- Security configuration changes.
- Export/restore and other sensitive owner actions.

### Operational health
- Generation job failures and provider errors.
- Database/storage health signals.
- Rate-limit and abuse-control events.
- Recent deployment/environment identifiers, without exposing secrets.

Do not label a user or event “compromised” based on a single weak signal. Show evidence, time, and severity rationale.

## 6. Owner bootstrap and recovery

- Define a one-time, controlled owner bootstrap procedure before launch.
- Never hardcode the owner email, password, access code, or secret in frontend source or Git.
- Require MFA or equivalent strong step-up verification for sensitive owner actions where supported.
- Provide a documented recovery process that verifies ownership independently.
- Avoid permanent shared owner passcodes.
- Ensure support/admin staff cannot silently impersonate the owner.
- Log owner bootstrap, recovery, MFA changes, and privileged role changes.

## 7. Sensitive action protection

Require fresh authentication or step-up verification for:
- Changing owner identity or security settings.
- Granting or revoking admin/owner roles.
- Account-wide backup and restore.
- Credit balance adjustments and refunds.
- Changing provider integrations or secret references.
- Deleting accounts or bulk project data.
- Changing production deployment configuration.

Use explicit confirmation for destructive actions and record an audit event with actor, target, outcome, and request ID.

## 8. API authorization requirements

Every protected API route must:
- Validate the session/token using the chosen provider's recommended method.
- Resolve the internal user ID from verified identity claims.
- Check active account status.
- Enforce role and resource ownership.
- Validate request data and reject unexpected privilege fields.
- Apply rate limits and safe error responses.
- Return 401 for unauthenticated requests and 403 for authenticated but unauthorized requests, without leaking resource existence unnecessarily.

The current frontend's `X-Studio-Pass` and `X-Owner-Pass` headers are legacy observed behavior only. Do not copy them as the 6.0 security design without a deliberate threat review.

## 9. Audit event model

Use append-only audit events for:
- Login success/failure and logout.
- Session revocation.
- Role grant/revocation.
- Owner setting changes.
- Sensitive data export/restore.
- Credit adjustments.
- Provider integration changes.
- Repeated authorization denials.

Store only necessary metadata. Never record passwords, tokens, raw cookies, full authorization headers, or secret values. Define access controls and retention periods before collecting IP-derived or device-related information.

## 10. Security test matrix

| Test | Expected result |
|---|---|
| No session calls protected API | 401 / denied |
| Expired or revoked session | Denied |
| Suspended user signs in or uses old session | Denied |
| Creator requests another user's private project | 403 / denied |
| Viewer attempts a write | Denied |
| Creator calls owner-only route | 403 / denied |
| Client sends `role: owner` in request body | Ignored or rejected; no privilege change |
| User attempts self-role escalation | Denied and audited |
| Session cookie missing CSRF protection on state change | Request rejected |
| Logout then reuse prior session | Denied |
| Owner performs sensitive action without required step-up | Denied |
| Role is revoked while session exists | New privileged action denied |
| Logs inspected after authentication | No credentials or tokens present |
| Repeated failed login attempts | Rate-limited and recorded safely |

## 11. Implementation sequence

1. Confirm user types: private owner-only, invited team, or public self-service accounts.
2. Select and document the identity provider and session architecture.
3. Define permission matrix for each API route.
4. Add development-only identity configuration and owner bootstrap.
5. Implement server-side authentication middleware and resource authorization.
6. Add audit-event writes and rate limits.
7. Build login/logout and owner security UI.
8. Run the security test matrix against isolated development resources.
9. Review recovery, account deletion, and privacy retention.
10. Only after staging review, plan any production migration separately.

## 12. Decisions required

- Is RiRi 6.0 initially private to one owner, or will it support invited users/public registration?
- Are team roles required at launch?
- Which identity provider is acceptable for budget, region, and user experience?
- What MFA methods and recovery channels are supported?
- What audit retention period is appropriate?
- Which owner actions require step-up verification?

## 13. Explicit boundaries

This is a design document, not a claim that login, MFA, roles, sessions, or Owner Security Dashboard are implemented. The actual Worker source remains unverified. No production Worker, production secret, `main` branch, or live user account was changed.
