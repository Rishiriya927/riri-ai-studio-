# RiRi 6.0 API contract

All API routes except `GET /health` require:
`Authorization: Bearer <OWNER_API_TOKEN>`

## Routes

- `GET /health` — minimal service health.
- `GET /api/owner/summary` — project, task and pending approval counts.
- `GET /api/projects` — latest 100 projects.
- `POST /api/projects` — create a project. JSON: `{"name":"Baxter Adventure Series","description":"..." }`.
- `GET /api/tasks` — latest 100 agent tasks.
- `POST /api/tasks` — queue a task record. JSON: `{"agentId":"project-planner","objective":"Plan the next episode","projectId":null}`.

## Important limitations

The task endpoint records a queued task only; it does not yet dispatch the agent. Approval records are schema foundations and no approval decision endpoint is exposed. The static Business HQ is not yet wired to this API. The bearer token is a temporary single-owner development gate, not a finished login/session/MFA system.

## Before any deployment

- Create a new 6.0 D1 database and apply migrations.
- Set `OWNER_API_TOKEN` as a Worker secret.
- Set `ALLOWED_ORIGIN` to the exact 6.0 dashboard origin.
- Run TypeScript checks, migration tests, API integration tests and security review.
- Use a new staging Worker name; never overwrite the RiRi 5.0 Worker.
- Keep paid generation, external publishing, client outreach, financial actions and production deployment behind explicit owner approval.
