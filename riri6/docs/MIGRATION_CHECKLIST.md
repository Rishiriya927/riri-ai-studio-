# RiRi 5.0 to 6.0 Migration Checklist

## Baseline and safety
- [x] Create a dedicated 6.0 development branch.
- [ ] Verify the full repository and deployment configuration.
- [ ] Back up frontend, Worker source, Cloudflare configuration, D1/KV data, and R2 assets where applicable.
- [ ] Confirm the production Worker and Pages project names without changing them.
- [ ] Inventory secrets by name only; never export secret values.

## Existing feature parity
- [ ] Dashboard and project management
- [ ] Story Studio and characters
- [ ] Scene Planner and AI Generation
- [ ] Audio Studio and selectable voice mapping
- [ ] Music Studio, lyrics and Shayari
- [ ] Movie Editor and real export pipeline
- [ ] Credit Manager and provider usage accounting
- [ ] Owner Security and settings
- [ ] Full backup/restore coverage

## Known items to validate from the prior source audit
- [ ] Resolve the frontend video-button disabled-state bug.
- [ ] Confirm video provider resolution support and actual 1080p output before advertising 1080p.
- [ ] Replace critical structured KV records with D1-backed data models where appropriate.
- [ ] Map visible voice choices to actual provider voice IDs.
- [ ] Add rate limits, spend caps, idempotency and stronger owner authentication.
- [ ] Verify all provider integrations and live deployment configuration.

## 6.0 capabilities
- [ ] Business HQ and Master AI Director
- [ ] Agent registry, permissions and workflow engine
- [ ] Media production pipeline and asset library
- [ ] YouTube and Meta integrations with approval gates
- [ ] CRM and international client workflow
- [ ] Finance, budgets and revenue reporting
- [ ] Autonomous health monitoring and safe maintenance
- [ ] Staging, tests, release and rollback automation

## Release gate
Do not replace the 5.0 production deployment until feature parity, security, backup/restore, cost limits, integration tests, and owner acceptance are complete.
