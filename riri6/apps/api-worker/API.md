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
- `GET /api/approvals` — latest 100 approval records.
- `POST /api/approvals` — create a pending approval request. JSON: `{"actionKind":"publish","reason":"Owner review required","taskId":null}`. Supported kinds: `spend`, `publish`, `outreach`, `finance`, `permission_change`, `production_deploy`.
- `POST /api/approvals/:id/decision` — decide one pending approval. JSON: `{"decision":"approved"}` or `{"decision":"rejected"}`. A decision is accepted only while the record is pending; the result is written to the audit log.
- `GET /api/audit-logs` — latest 100 audit events.

## Important limitations

The task endpoint records a queued task only; it does not yet dispatch the agent. Approval decisions are currently made through the temporary bearer-token gate and are not yet backed by finished owner login/session/MFA or a dashboard approval UI. The static Business HQ is not yet wired to this API.

## Before any deployment

- Create a new 6.0 D1 database and apply migrations.
- Set `OWNER_API_TOKEN` as a Worker secret.
- Set `ALLOWED_ORIGIN` to the exact 6.0 dashboard origin.
- Run TypeScript checks, migration tests, API integration tests and security review.
- Use a new staging Worker name; never overwrite the RiRi 5.0 Worker.
- Keep paid generation, external publishing, client outreach, financial actions and production deployment behind explicit owner approval.
