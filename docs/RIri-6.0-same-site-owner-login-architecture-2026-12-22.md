# RiRi 6.0 Same-Site Owner Login Architecture — 2026-12-22

## Decision status
Design proposal only. No DNS, Cloudflare routing, frontend origin, cookie settings, Worker configuration, secrets, or deployments were changed.

## Current issue
The current preview UI origin is `https://rishiriya927.github.io` while the API is `https://riri6-api-preview.udaandigitalstudio533.workers.dev`. These are different sites. The current `__Host-riri6_session; SameSite=None; Secure` cookie is therefore a third-party cookie in the browser context. Browser privacy controls and embedded Android webviews may block or partition it. A successful login response alone does not prove the browser will send the cookie on later API calls.

## Recommended target
Use a dedicated RiRi 6.0 preview hostname under a domain controlled by the owner, with the frontend and API on the same site. Preferred arrangement:
- Frontend: `https://app-preview.<owner-domain>`
- API: `https://api-preview.<owner-domain>`
- Both HTTPS, same registrable domain, separately scoped services.
- Keep the preview Worker and D1 staging database isolated from RiRi 5.0.
- Configure exact CORS allowlist for the preview frontend only.
- Use `Secure; HttpOnly; SameSite=Lax` session cookie after browser validation. Keep `__Host-` prefix only if cookie is host-only, Path=/, Secure, and no Domain attribute.
- Keep all state-changing endpoints requiring exact Origin validation and JSON content type; add explicit CSRF token validation if any same-site cross-origin POST is retained. SameSite is defense-in-depth, not a replacement for Origin checks.

## Alternatives
1. **Custom same-site hostname (recommended):** best compatibility and control, requires a domain/subdomain and DNS/Cloudflare setup.
2. **Same-origin Cloudflare Pages/Worker proxy:** route API requests through the frontend origin. This can avoid third-party cookies but requires carefully designed routing and deployment; it must be preview-only.
3. **Keep GitHub Pages + workers.dev:** not recommended for dependable browser session auth because third-party cookie behavior is outside the app's control.

## Rollout gates
1. Owner confirms or provides a domain they control, if choosing option 1.
2. Configure preview-only DNS and Worker custom domain; do not alter production Worker or RiRi 5.0.
3. Update frontend API base URL and exact CORS origin.
4. Change cookie SameSite policy only after the same-site topology is live.
5. Verify on Android Chrome: login, refresh, session read, task POST, task GET, logout, and cookie absence after logout.
6. Verify blocked third-party cookies do not affect same-site session operation.
7. Keep task dispatch disabled until authentication and project ownership migration are separately reviewed and approved.

## Security notes
- Never store session tokens in localStorage or expose them to JavaScript.
- Never relax CORS to wildcard when credentials are enabled.
- Never trust a client-supplied owner ID; derive owner identity from the verified session.
- Keep rate limiting fail-closed and preserve the Durable Object as an internal-only binding.
- MFA is not currently implemented; do not claim MFA protection.
- Do not enable agent execution, apply migration 0003, or deploy this design without explicit owner approval.

## Current status
The task API test suite is committed and GitHub Actions run `51110992024` completed successfully. This design remains unimplemented pending the domain/routing decision and owner approval.
