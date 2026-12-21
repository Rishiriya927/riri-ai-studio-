# RiRi 6.0 API Worker

Starter Cloudflare Worker with:
- public minimal health endpoint
- bearer-token protected API namespace
- D1-backed owner project count endpoint
- no public publishing, outreach, payment or generation endpoints

## Local validation
Install dependencies and run Wrangler type checks/tests before deployment. This worker is not deployed and must not replace the RiRi 5.0 Worker.

## Required configuration
- New D1 database binding named `RIRI_DB`
- Worker secret named `OWNER_API_TOKEN`\n- Optional Worker secret named `ELEVENLABS_API_KEY` for the authenticated voice catalogue proxy. Configure it only with `wrangler secret put ELEVENLABS_API_KEY` in the isolated RiRi 6.0 development Worker; never add it to `wrangler.jsonc`, source control or browser storage. The voice catalogue proxy does not generate speech.
- Development environment variable `ENVIRONMENT`

Do not commit secrets or the real D1 database ID.
