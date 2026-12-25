# RiRi 6.0 API Worker

Staging deployment is controlled by the CI workflow on `riri-6.0-development`; commits marked `[deploy-staging]` trigger the isolated staging Worker deployment after validation.

Starter Cloudflare Worker with:
- public minimal health endpoint
- bearer-token protected API namespace
- D1-backed owner project count endpoint
- no public publishing, outreach, payment or generation endpoints

## Local validation
Install dependencies and run Wrangler type checks/tests before deployment. This worker is not deployed and must not replace the RiRi 5.0 Worker.

## Required configuration
- New D1 database binding named `RIRI_DB`
- Worker secret named `OWNER_API_TOKEN`\\n- Optional Worker secret named `ELEVENLABS_API_KEY`\\n- Optional Google Gemini TTS credentials: `GOOGLE_CLOUD_PROJECT_ID` (variable or secret), `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (secrets). The service account must have the required Vertex AI permissions and the Gemini platform API must be enabled. The Google voice catalogue proxy uses OAuth 2.0 service-account JWT exchange; it does not accept a browser API key. Speech synthesis is not enabled by this catalogue-only integration. for the authenticated voice catalogue proxy. Configure it only with `wrangler secret put ELEVENLABS_API_KEY` in the isolated RiRi 6.0 development Worker; never add it to `wrangler.jsonc`, source control or browser storage. The voice catalogue proxy does not generate speech.
- Development environment variable `ENVIRONMENT`

Do not commit secrets or the real D1 database ID.
