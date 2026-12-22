# RiRi 6.0 Owner Password Verification — 2026-12-22

## Implemented

- Added `workers/preview/src/auth/password.js`.
- Uses PBKDF2-HMAC-SHA-256 via Web Crypto.
- Default work factor: 310,000 iterations; accepted range: 310,000–1,000,000.
- Uses a cryptographically random 16-byte salt by default.
- Encoded format: `pbkdf2-sha256$iterations$salt-base64url$derived-key-base64url`.
- Verifier rejects malformed encodings, weak work factors, oversized passwords, and invalid salt/key sizes.
- Comparison uses a fixed-length XOR accumulation rather than early exit.
- Added unit tests for successful verification, wrong passwords, random salts, malformed hashes, and parameter bounds.

## Deployment and authentication boundary

- This is a password hashing/verifier primitive only.
- No owner password, hash, email, or bootstrap credential has been created or stored.
- No login route is exposed and no password is accepted by the Worker yet.
- Before a login route can be enabled, configure an owner identifier and password hash as server-side Worker secrets, implement login throttling/lockout, CSRF protection, origin/cookie policy, owner account disable/recovery handling, and add end-to-end tests.
- Never place plaintext passwords or password hashes in source control, browser storage, logs, or chat.
- Do not enable login until rate limiting is enforced at a trusted edge or server-side shared limiter.

## Next

Design and implement a tested login throttling mechanism and a protected auth route, then integrate the existing session helpers. Keep the route disabled until the owner supplies/configures credentials through the Cloudflare secret interface.
