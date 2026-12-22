# RiRi 6.0 Owner Login Throttling Policy — 2026-12-22

## Implemented policy primitive

- Five failed attempts within a 15-minute window trigger a 15-minute lockout.
- Attempts during an active lockout are rejected with remaining lockout duration.
- The failure counter resets after the lockout expires or the failure window ages out.
- A successful login clears the failure state.
- Invalid policy parameters and timestamps are rejected.

## Critical integration requirement

This module is a pure policy function, not a deployed rate limiter. The caller must store state in a shared, atomic persistence layer. Do not use Worker isolate memory or browser storage: requests can land on different isolates and instances. Before exposing login:
- choose and configure a strongly consistent per-account limiter (prefer a Durable Object keyed by a non-reversible account identifier; optionally combine with a coarse IP limiter);
- persist/increment atomically and fail closed if the limiter is unavailable;
- return generic login errors to avoid account enumeration;
- add abuse controls and end-to-end concurrency tests;
- only then connect password verification and owner session creation.

No login endpoint is exposed, no credential has been configured, and no Worker deployment or D1 write was performed by this change.
