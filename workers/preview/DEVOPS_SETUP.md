# RiRi 6.0 DevOps read-only setup

The three-agent DevOps check is deliberately disabled until the owner explicitly enables its **read-only** scheduler gate. The scheduled Worker handler runs provider checks only when `DEVOPS_READONLY_CHECKS_ENABLED` is exactly `true`; this is distinct from queue execution and task-lease recovery.

## Runtime bindings

Configure these as encrypted Worker secrets or secure runtime variables in the preview environment only. Never commit token values, paste them into issues, or place them in frontend code.

| Name | Purpose |
| --- | --- |
| `GITHUB_READ_TOKEN` | Read the approved repository branch and Actions runs, jobs, and logs. |
| `CLOUDFLARE_READ_TOKEN` | Read Worker script metadata, deployments, and D1 database metadata. |
| `CLOUDFLARE_ACCOUNT_ID` | Account identifier used to scope read-only Cloudflare API requests. |
| `DEVOPS_READONLY_CHECKS_ENABLED` | Enables only the scheduled, read-only GitHub and Cloudflare provider checks. |
| `DEVOPS_AUTONOMY_ENABLED` | Separate gate for expired task-lease recovery; it is not required for read-only DevOps checks. Do not enable it as part of this setup. |
| `AGENT_SCHEDULED_EXECUTION_ENABLED` | Separate gate for scheduled queue consumption; enabling it also requires `AGENT_READONLY_EXECUTION_ENABLED=true`, a verified `OWNER_ID`, the preview `RIRI6_DB` binding, and an owner mapping for project `riri-6`. Keep it disabled until queue execution has its own explicit review. |

## Least-privilege permissions

- GitHub token: repository-scoped access to `Rishiriya927/riri-ai-studio-` with **Contents: read** and **Actions: read** only. Do not grant Contents write, Actions write, Administration, Secrets, or workflow-dispatch permissions.
- Cloudflare token: account-scoped **Workers Scripts: Read** and **D1: Read** only. Do not grant Workers Scripts: Edit, D1 Edit, account configuration write, or user/credential management permissions.
- Keep tokens out of browser bundles, GitHub commits, test fixtures, logs, and generated owner reports. Rotate or revoke them in the provider console if exposure is suspected.

## Safe activation checklist

1. Confirm the Worker is the preview service `riri6-api-preview`, not production `riri-ai-backend`.
2. Confirm the D1 binding points only to `riri6-staging-business-db`.
3. Review the provider token scopes against the read-only permissions above.
4. Configure secrets in the preview Worker environment; do not add real values to `wrangler.toml`.
5. Keep all execution gates unset until the owner has reviewed the target, credentials, and permissions. For a read-only provider check, the only scheduler flag to enable is `DEVOPS_READONLY_CHECKS_ENABLED=true`.
6. Run tests and verify a preview-only read-only check. Do not enable queue execution or task-lease recovery as a side effect.

## Explicitly out of scope

These agents cannot deploy Workers, merge pull requests, push code, change branch protection, modify secrets, write D1 data, apply migrations, delete resources, or spend money. The Chief Orchestrator's report is evidence-only and never grants write approval.

The cron declaration in `wrangler.toml` is source configuration only. It is not active in Cloudflare until a separately approved preview deployment. No deployment, secret configuration, or live activation is performed by this setup guide.
