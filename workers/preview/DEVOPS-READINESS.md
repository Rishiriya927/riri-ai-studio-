# RiRi 6.0 DevOps Readiness

Status snapshot: 2026-12-22. This checklist is for the isolated preview environment only.

## Scope and safety

- Repository: `Rishiriya927/riri-ai-studio-`
- Development branch: `riri-6.0-development`
- Preview Worker: `riri6-api-preview`
- Production Worker `riri-ai-backend` is out of scope and must remain untouched.
- The DevOps adapters must use HTTP GET only. Never add deploy, migration, secret-write, database-write, merge, or permission-changing operations to this monitoring path.
- Scheduled checks remain inert until the owner explicitly sets `DEVOPS_AUTONOMY_ENABLED=true`.

## Least-privilege configuration

Configure these Worker secrets/variables only in the preview environment; never commit values:

| Name | Type | Purpose |
| --- | --- | --- |
| `GITHUB_READ_TOKEN` | Secret | GitHub read-only repository and Actions inspection |
| `CLOUDFLARE_READ_TOKEN` | Secret | Cloudflare metadata inspection |
| `CLOUDFLARE_ACCOUNT_ID` | Variable | Account selector for metadata requests |

Recommended GitHub fine-grained token permissions for this monitor:
- Repository metadata: Read
- Contents: Read
- Actions: Read

Recommended Cloudflare API token permissions for the current adapter endpoints:
- Workers Metadata Read-Only
- D1 Metadata Read

Do not grant Workers Scripts Write, Workers Admin, D1 Write, or account-wide edit permissions to this monitor token.

## Verified deployment observations

The live Cloudflare read-only architecture inspection on 2026-12-22 confirmed:
- The preview Worker exists and has an active deployment.
- Its `RIRI6_DB` binding points to the staging database `riri6-staging-business-db`.
- Its workers.dev endpoint is enabled.
- Worker logs and traces are disabled in the inspected configuration. Runtime log/trace evidence therefore remains unavailable until the owner deliberately enables and configures observability.
- The live inspection did not change Worker settings, bindings, secrets, or database contents.

## Owner report contract

A report is complete only when both GitHub and Cloudflare agent results are complete. Missing credentials or unsupported observability must produce a partial report, never a green/complete result. Reports contain bounded summaries and evidence references; raw provider logs and secret values must not be persisted.

## Read-only verification checklist

- [ ] Configure the GitHub token with only the read permissions above.
- [ ] Configure the Cloudflare token with only the two metadata-read permissions above.
- [ ] Confirm the three configuration names exist in the preview Worker environment without exposing their values.
- [ ] Enable observability only after the owner chooses the required retention and access policy.
- [ ] Run the scheduled check in preview and confirm the owner report includes both provider statuses and evidence references.
- [ ] Keep deployment, migration, production writes, and permission changes behind separate owner-approved workflows.
