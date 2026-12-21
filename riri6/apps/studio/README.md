# RiRi 6.0 Studio UI migration map

**Baseline:** RiRi AI Studio 5.0 `index.html` on `main` (read-only audit; source SHA `3b02662550ca253afee65e607a78aac0bc117a8a`).

This is a migration inventory, not a claim that the 5.0 modules have already been ported.

## Existing 5.0 page map

| 5.0 page id | User-facing module | 6.0 migration treatment |
| --- | --- | --- |
| `dashboard` | Dashboard | Port layout and project overview; bind to 6.0 project/task APIs. |
| `story` | Story Studio | Port story editor; persist through versioned story-project API. |
| `characters` | Characters | Port character library; define versioned character and asset records. |
| `scenes` | Scene Planner | Port scene list/planner; connect to timeline and project persistence. |
| `generation` | AI Generation | Port prompt and generation UX; route requests through provider preflight/gateway only. |
| `audio` | Audio Studio | Port voice/audio UX; use explicit voice selections and private media records. |
| `music` | Music Studio | Port music, song, album, lyrics and Shayari workflows as submodules. |
| `movie` | Movie Editor | Port editor/export planner; connect to 6.0 timeline and render job model. |
| `credits` | Credit Manager | Rebuild accounting; keep provider spend distinct from internal RiRi Credits. |
| `owner` | Owner Security | Rebuild against server-verified owner sessions and audit events; do not port legacy pass logic. |
| `settings` | Settings | Port safe preferences; validate backup/import data before applying. |

## Porting rules

1. Keep the 5.0 root app and production Worker untouched. Work only in this 6.0 branch.
2. Port presentation and user workflows, not legacy production endpoints, credentials, or trust assumptions.
3. Do not copy Studio Pass / Owner Pass as authentication. No browser-stored owner secrets or session tokens.
4. All generation requests must be preflighted and routed through the 6.0 provider boundary. No direct provider calls from UI.
5. Keep provider usage/cost ledger separate from internal RiRi Credits.
6. Keep Business HQ as the 6.0 control-plane area; Studio is the media-production workspace.
7. Preserve selectable male/female voice workflows, six target voice-age categories (baby, child, young, teen, mature adult, senior), and Hindi/English production paths as first-class Studio requirements. The Audio Studio can save profile metadata and search the ElevenLabs and Google Gemini voice catalogues through development API proxies when their respective server-side credentials are configured when the `ELEVENLABS_API_KEY` Worker secret is configured. Voice preview URLs are provided by the upstream catalogue. Speech generation remains disconnected; provider age filters are only applied for the values actually supported by ElevenLabs (young, middle-aged, old).
8. Do not enable live production integrations, migrations, paid resources, or deployment as part of UI porting.

## Current parity status

- [x] 5.0 navigation and page IDs inventoried.
- [x] Migration treatment assigned to all 11 top-level pages.
- [x] 6.0 Studio shell and navigation preview ported (local preview only; not production-integrated).
- [ ] Dashboard parity and full 6.0 API adapter (project create/list is connected when an isolated development API is explicitly configured; remaining dashboard data is not wired).
- [ ] Story, Characters and Scene Planner parity.
- [ ] Generation, Audio and Music workflows.
- [ ] Movie Editor, Credit Manager, Owner Security and Settings.
- [ ] Automated parity and security acceptance tests.


## Development API integration status

The Studio Settings page can connect to a user-supplied RiRi 6.0 API over HTTPS (localhost is allowed for local development). The temporary bearer token is held in page memory and cleared on disconnect or reload. The Studio verifies the API `/health` identity before using it. Project list and create operations use `/api/projects`; when disconnected, project drafts remain browser-local. No production API URL or token is configured. The API connection has not been validated against a provisioned isolated staging environment, and story/character/scene persistence remains browser-local.

Update the parity checklist only when the corresponding implementation and tests exist.
