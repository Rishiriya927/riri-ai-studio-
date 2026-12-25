# Owner Authentication and Approval Integration Readiness

## Current implementation status

The API Worker integrates server-side owner credential verification, RFC 6238 TOTP enrollment and login verification, encrypted TOTP secret storage, MFA-verified session issuance, session validation/revocation, exact-origin and CSRF checks, and deny-by-default permission enforcement.

## First-owner bootstrap implementation

A staging-only first-owner bootstrap route is implemented at `POST /api/auth/bootstrap/first-owner`.

- It is disabled unless `ENVIRONMENT=staging` and owner-controlled `OWNER_BOOTSTRAP_TOKEN` and `OWNER_BOOTSTRAP_OWNER_ID` bindings are present.
- It requires exact configured Origin/Referer validation, JSON content type, Cloudflare source identity, and the persistent login rate limiter.
- Owner ID is read only from server configuration, never from the request body.
- The bootstrap token must be canonical base64url for 32 random bytes and is compared in constant time.
- The initial credential is stored only as a salted PBKDF2-SHA256 hash (310,000 iterations).
- A singleton claim, credential, 13 owner permissions, and audit event are written in one D1 batch and bound by a random attempt ID.
- The audit event contains neither bootstrap token nor plaintext credential.
- Successful bootstrap does not enroll TOTP, issue a session, or call an external provider. TOTP enrollment and MFA login remain separate mandatory steps.
- Remove the bootstrap secret immediately after successful use.

Migration `0014_owner_bootstrap_state.sql` adds the singleton claim table. It is code only and has not been applied to any database.

## Remaining staging acceptance gates

1. Review and approve the bootstrap mechanism and exact owner identity.
2. Separately approve migrations 0001–0014 on the dedicated RiRi 6.0 staging D1 only.
3. Set `OWNER_BOOTSTRAP_OWNER_ID` and provision a 32-byte random base64url `OWNER_BOOTSTRAP_TOKEN` directly in isolated staging. Never paste secret values into chat.
4. Provision `OWNER_TOTP_ENCRYPTION_KEY` directly as a server-only secret.
5. After separate deployment approval, call the bootstrap route once over TLS, verify the audit record, then remove the bootstrap token secret.
6. Enroll authenticator-app TOTP and verify login/session, permission allow/deny, CSRF/origin rejection, logout/revocation, and audit attribution.
7. Verify protected approval execution in isolated staging. Provider use/spending requires separate approval.

## Safety boundary

No migration application, secret or permission changes, staging deployment, production writes, merge, destructive action, or provider spending is authorized by this code change. RiRi 5.0 remains untouched.
