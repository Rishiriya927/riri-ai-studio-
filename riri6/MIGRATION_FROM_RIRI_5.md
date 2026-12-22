# RiRi 5.0 → RiRi 6.0 Migration Plan

## Decision

RiRi 6.0 will use the existing RiRi 5.0 Studio as its product and UX baseline.
The 6.0 architecture remains the target backend/control plane, but the work
priority changes from building a separate greenfield Studio UI to migrating
and upgrading the proven 5.0 modules in place within the 6.0 development tree.

This plan does not change the main branch, the production Worker, production
data, or any Cloudflare resource. The original RiRi 5.0 files remain the
reference and rollback source.

## Audited baseline

- Source: root index.html on main.
- Source commit: 344165d95518290cf28469c9d3847815de498851 (main at audit).
- File size: approximately 80 KB; 1,796 lines.
- The page already contains UI sections for Dashboard, Story Studio,
  Character Library, Scene Planner, AI Generation, Audio Studio, Music Studio,
  Song Creator, Music Library, Album Creator, Lyrics Manager, Shayari Studio,
  Movie Editor & Export Planner, Provider Credit Manager, Owner Security
  Dashboard, Baxter Production Wallet, and Studio Settings.
- The existing page calls the production Worker by default and includes
  legacy Studio Pass / Owner Pass request flows. These must not be copied into
  6.0 as active production connections or treated as secure 6.0 authentication.
- Some settings and studio data use browser localStorage. Sensitive session
  tokens and owner credentials must not be migrated into browser storage.

The current 6.0 Business HQ is a separate development preview with project,
task, approval, media, story, timeline and voice controls. It does not yet
replace the complete 5.0 movie-production experience.

## Migration strategy

### Phase 1 — Preserve and map
- Keep the original 5.0 index.html and backups untouched on main.
- Create a 5.0-to-6.0 feature map and identify UI, state, API, storage and
  provider dependencies for every module.
- Classify each feature as reuse, adapt, or rebuild.
- Capture baseline screenshots and behavior tests before changing a module.

### Phase 2 — Bring the 5.0 Studio UI into the 6.0 development tree
- Port the 5.0 navigation, page structure, forms and user workflows into a
  new 6.0 Studio app.
- Remove production Worker defaults and all legacy production-only auth
  assumptions from the 6.0 copy.
- Use only the 6.0 API contract and explicit development/staging configuration.
- Keep the Business HQ control plane as a separate route/area; do not discard
  its project, approval, audit or workflow capabilities.

### Phase 3 — Connect modules incrementally
- Story Studio, Character Library and Scene Planner → 6.0 story/project APIs.
- AI Generation → 6.0 Provider Gateway with preflight estimates and approval
  gates; never silently use paid providers.
- Audio, songs, selectable male/female voices and Shayari → 6.0 audio/media
  APIs and saved voice selections.
- Movie Editor → 6.0 timeline, private media assets and export workflow.
- Provider Credit Manager and Baxter Production Wallet → separate provider
  usage, internal RiRi Credits and finance ledger; never mix these balances.
- Owner Security Dashboard → new server-side credential/MFA/session design,
  not the legacy Owner Pass endpoint.
- Studio Settings → validated export/import backup and non-sensitive
  preferences only.

### Phase 4 — Parity and acceptance
- Add a feature-by-feature parity checklist and browser-level regression tests.
- Verify English/Hindi workflows, voice selection, project persistence,
  private media access, timeline editing and export preflight.
- Confirm 5.0 data is not silently overwritten or migrated without an
  explicit backup and owner-approved migration plan.
- Keep 6.0 development isolated until staging is approved and verified.

## Reuse classification

| RiRi 5.0 area | 6.0 treatment |
|---|---|
| Dashboard and navigation | Reuse UX; connect to 6.0 Business HQ APIs |
| Story Studio | Reuse UX; adapt to story/project APIs |
| Character Library | Reuse UX; add versioned character data/assets |
| Scene Planner | Reuse UX; adapt persistence and timeline linkage |
| AI Generation | Reuse UX; replace provider calls with gateway/preflight |
| Audio Studio | Reuse UX; connect voice selections and private media |
| Music / Song Creator | Reuse UX; connect provider gateway and media jobs |
| Lyrics Manager / Shayari | Reuse UX; preserve text workflows and voice/music links |
| Movie Editor | Reuse UX; connect to 6.0 timeline and export queue |
| Provider Credit Manager | Rebuild ledger semantics; separate provider usage from RiRi Credits |
| Owner Security Dashboard | Rebuild security integration; no legacy Owner Pass reuse |
| Baxter Production Wallet | Adapt to audited internal ledger and provider cost records |
| Studio Settings | Reuse safe preferences; redesign backup/import validation |

## Immediate implementation order

1. Fix and keep the 6.0 CI green.
2. Add the 5.0 feature map and a dedicated 6.0 Studio app shell.
3. Port the 5.0 navigation and non-sensitive UI in small, testable slices.
4. Replace each legacy backend call with a typed 6.0 API adapter before enabling it.
5. Add parity tests per migrated module.

## Explicitly out of scope without separate approval

- Modifying main or overwriting the 5.0 production files.
- Deploying or changing the production Worker or its secrets.
- Applying D1 migrations to any existing database.
- Provisioning staging resources or incurring paid provider/compute costs.
- Moving real user data, credentials, tokens or production assets.
- Merging the draft PR or deploying 6.0.
