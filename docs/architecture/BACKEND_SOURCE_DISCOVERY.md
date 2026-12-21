# RiRi 6.0 — Backend Source Discovery

**Branch:** `riri-6.0-development`  
**Date:** 2026-12-21  
**Result:** The existing frontend references a Cloudflare Worker, but the Worker implementation has not been located in this repository.

## Confirmed frontend backend target

`https://riri-ai-backend.udaandigitalstudio533.workers.dev`

The frontend references the legacy Studio Pass and Owner Pass headers and the routes documented in `API_CONTRACT_DRAFT.md`.

## Repository paths checked

The following conventional Worker entry/config paths were checked on the development branch and were not found:

- `worker.js`
- `src/index.js`
- `src/worker.js`
- `functions/api/[[path]].js`
- `wrangler.toml`
- `wrangler.jsonc`
- `_worker.js`
- `backend/worker.js`
- `api/index.js`

This is a targeted path check, not proof that no backend source exists anywhere else (for example, in a different repository, Cloudflare dashboard editor, or another deployment source).

## Required next step

Obtain the deployed Worker source safely from the Cloudflare dashboard or identify its actual source repository. If the Worker editor offers a download/export option, export the source and add it to the 6.0 development workspace only after removing secrets and reviewing for sensitive values.

Do not copy secret values, API tokens, passwords, private keys, or production credentials into GitHub.

## RiRi 6.0 isolation rule

Do not edit or redeploy the existing Production Worker `riri-ai-backend`. Once the source is available, create a separate 6.0 Worker project and development bindings, then validate it in a non-production environment.

## Status

- [x] Confirm frontend Worker URL and API call sites.
- [x] Check common Worker source/config paths in this repository.
- [ ] Locate and inspect actual Worker source.
- [ ] Verify the real API contract against implementation.
- [ ] Design and build isolated RiRi 6.0 backend.
