# RiRi 6.0 Durable Owner Login Limiter — 2026-12-22

## Added

- Durable Object class: `OwnerLoginRateLimiter`.
- Wrangler binding: `OWNER_LOGIN_LIMITER`.
- SQLite-backed Durable Object migration declaration: `v1-owner-login-limiter`.
- Object serializes read/modify/write state through a storage transaction.
- Five failures in 15 minutes trigger a 15-minute lockout; success clears the failure state.
- Strict POST-only input validation and bounded opaque-key validation.
- Unit tests cover invalid requests, lockout, expiry, and reset.

## Security boundary

This is not yet called by the Worker routes. No login endpoint is exposed. The Durable Object must be addressed using a server-generated keyed hash of the owner account identifier (and a separate key for any IP limiter); never use a raw email, username, or user-supplied arbitrary key as the Durable Object name. The Worker must call the binding, fail closed if unavailable, and must not reveal whether an account exists.

## Deployment gate

The Wrangler binding and migration are committed on the development branch, but have NOT been deployed. Applying the migration requires a separate preview Worker deployment and explicit verification that it affects only `riri6-api-preview`. Do not deploy to or modify the RiRi 5.0 production Worker. Before login route integration, configure the owner credential hash as a server-side secret, add keyed account identifier derivation, add request/IP controls and end-to-end tests.
