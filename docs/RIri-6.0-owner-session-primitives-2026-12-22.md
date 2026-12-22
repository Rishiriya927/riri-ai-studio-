# RiRi 6.0 Owner Session Primitives — 2026-12-22

## Added

- `workers/preview/src/auth/owner-session.js`
- `workers/preview/test/owner-session.test.js`

## Security behavior

- Generates 256-bit cryptographically random opaque session tokens using Web Crypto.
- Stores only a SHA-256 digest in the existing `owner_sessions.token_digest` column.
- Uses parameterized D1 statements.
- Session lookup requires matching digest, `revoked_at IS NULL`, and `expires_at > now`.
- Session revocation updates only the matching active digest.
- Cookie serializer defaults to a `__Host-` cookie with `Secure`, `HttpOnly`, `Path=/`, and `SameSite=Strict`; it does not set a Domain attribute.
- Session duration is bounded to 1 hour through 30 days; default is 24 hours.

## Not enabled yet

These are low-level session primitives, not a complete authentication system.

- No password verifier, owner account table, bootstrap flow, login endpoint, logout route, CSRF middleware, rate limiting, MFA, or owner-disabled check exists yet.
- The Worker does not import or call these helpers.
- Do not configure `SameSite=None` for cross-site cookies until a signed CSRF strategy and the final frontend origin/cookie behavior are verified. Browser third-party-cookie restrictions may affect GitHub Pages to workers.dev.
- No secrets or credentials were created.
- No D1 writes or Worker deployment were performed.

## Next gate

Review and implement the owner account/bootstrap design, password hashing policy, login throttling, CSRF strategy, final frontend origin, and owner-disabled lookup. Add tests before exposing any authentication route. Only then integrate session verification into protected project and agent-task endpoints.
