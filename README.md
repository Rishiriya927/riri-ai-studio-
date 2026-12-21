# RiRi AI Autonomous Business OS 6.0 — Development

This repository contains the RiRi AI Studio application. Version 6.0 work must remain isolated from the RiRi 5.0 production release.

## Branch safety

- Active development branch: `riri-6.0-development`
- Do not commit or push RiRi 6.0 work to `main`.
- Do not change, redeploy, or overwrite the production Cloudflare Worker `riri-ai-backend`.
- Treat existing production services, credentials, bindings, and stored data as read-only until a separate 6.0 environment is deliberately configured.
- Keep secrets out of source control. Use Cloudflare secrets or an appropriate local environment file excluded from Git.

## Current verified baseline

The development branch currently contains a single-page HTML application (`index.html`) with these areas:

- Dashboard
- Story Studio
- Characters
- Scene Planner
- AI Generation
- Audio Studio
- Music Studio
- Movie Editor
- Credit Manager
- Owner Security
- Settings

Observed implementation notes from the current frontend:

- Scene, story, and character data use browser `localStorage`; this is not yet evidence of server-side persistence.
- AI Generation calls the existing Worker URL at `riri-ai-backend.udaandigitalstudio533.workers.dev`.
- Music Studio includes external music-service handoff/import workflows; do not describe it as native music generation unless a provider integration is implemented and verified.
- Movie Editor currently indicates that final MP4 editing/clip assembly is not connected.
- The Cloudflare Production Worker has existing Workers AI and KV bindings. Do not modify it as part of 6.0 development.

## RiRi 6.0 engineering approach

1. Inspect the existing frontend and backend contracts before changing behavior.
2. Build and test new features only on `riri-6.0-development`.
3. Create separate 6.0 backend resources and bindings before connecting the 6.0 frontend.
4. Add server-side persistence with explicit schema, migrations, validation, and access control; do not treat KV as a relational database.
5. Keep provider credentials server-side and enforce owner/user authorization on every protected API.
6. Add tests and document manual verification steps for each feature.
7. Promote changes to production only after explicit review and approval.

## Next technical checkpoints

- [ ] Inventory the complete frontend and all API routes.
- [ ] Identify the source and deployment workflow for the current Worker without changing Production.
- [ ] Define an isolated RiRi 6.0 Worker and storage/database plan.
- [ ] Design authentication, owner permissions, and audit logging.
- [ ] Move project/scene persistence behind authenticated APIs.
- [ ] Add automated checks and a repeatable preview/deployment workflow.

## Important

This document records the inspected baseline and safety rules. A checklist item is not complete until its implementation and verification are recorded in a commit.
