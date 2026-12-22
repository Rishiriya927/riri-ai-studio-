# RiRi 6.0 Owner Authentication Routes — 2026-12-22

## Implemented on development branch

- Added `POST /api/auth/login`, `GET /api/auth/session`, and `POST /api/auth/logout`.
- Login accepts a bounded JSON password body only; there is no username/email enumeration.
- Password verification uses the existing PBKDF2-SHA-256 verifier.
- Login is fail-closed on missing Durable Object binding or rate-limit key.
- A server-side HMAC-SHA-256 key derives an opaque stable Durable Object account key; the raw owner ID is not used as the DO object name.
- Failed attempts use the shared Durable Object lockout counter.
- Successful login creates an opaque 256-bit session cookie; only the SHA-256 digest is stored in D1.
- Session cookies are Secure, HttpOnly, host-only, and SameSite=None for the current cross-origin GitHub Pages-to-workers.dev preview arrangement. The Worker enforces exact Origin on login/logout and uses credentialed CORS with an exact allowlist.
- Session lookup checks owner ID, expiry, and revocation. Logout revokes the server-side session.

## Preview-only configuration required before use

Configure the following on the isolated `riri6-api-preview` Worker only:

- `OWNER_ID`: a stable opaque owner identifier (not a public email).
- `OWNER_PASSWORD_HASH`: a PBKDF2 hash produced locally using the shipped `createPasswordHash` helper. Never send the plaintext password through chat or commit it.
- `OWNER_RATE_LIMIT_KEY`: a random secret of at least 32 bytes used as the HMAC key.
- `RIRI6_APP_ORIGIN` is a non-secret preview variable set in `wrangler.toml` to the exact GitHub Pages origin.

Do not configure these values on the RiRi 5.0 Worker. Do not commit secret values.

## Frontend requirement

Browser requests to the API must use `credentials: "include"` so the session cookie is sent and accepted. Cross-site cookie policies can block third-party cookies in some browsers; a same-site custom domain for the dashboard and API is preferable before production. Never weaken the exact Origin check to work around browser cookie restrictions.

## Not yet enabled or verified

- No owner ID, password hash, HMAC secret, or other credential was created or configured.
- No live login was attempted.
- No D1 writes, schema migrations, Worker deployment, or real session creation was performed.
- MFA is not implemented; session responses explicitly report the stored MFA flag.
- This is an initial single-owner preview login, not a production-ready identity platform.
- Agent task submission/status APIs remain unexposed; project authorization is still required before connecting authenticated owner sessions to task queue operations.

## Safety boundary

The route code is on `riri-6.0-development` only. Deployment and secret configuration require explicit approval and must target only the isolated preview Worker. RiRi 5.0 production remains untouched.
