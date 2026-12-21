# RiRi 6.0 Autonomous Operating Policy

**Operating mode: Autonomous, with mandatory owner approval for protected actions.**

## May run automatically (within configured limits)

- Project planning, story and scene breakdown, task assignment and internal coordination.
- Draft generation, analysis, quality checks and non-public previews.
- Health checks, usage reporting, safe retries and diagnostics.
- Local/internal data organization and non-destructive maintenance.
- Recommendations and drafts for marketing, publishing and business operations.

## Must stop and request owner approval

1. Any paid generation, subscription, purchase, charge or budget increase.
2. Publishing, scheduling or modifying public posts/videos, thumbnails or channel metadata.
3. Sending client outreach, emails, DMs, proposals or other external communications.
4. Payments, refunds, invoices marked paid, transfers or other financial commitments.
5. Changing user roles, permissions, credentials, OAuth scopes or security settings.
6. Production deployments, destructive migrations, deletion of production data or irreversible changes.

## Enforcement requirements

- A protected action must create an approval request and remain blocked until an authenticated owner approves it.
- Record approver, action, target, timestamp, decision and relevant cost in the audit log.
- Approval must be scoped to the exact action and expire; it must not grant blanket future permission.
- If policy classification, owner identity, budget or provider cost is unknown, fail closed.
- Never store provider secrets in GitHub source files or browser storage.
- Internal RiRi credits must never be treated as provider credits or payment authorization.

## Current implementation status

The approval-policy module defines the autonomous mode and protected action categories. Full owner login/MFA, approval API/UI, durable job dispatch and audit enforcement across every connector are still development work. This policy file does not claim those systems are already operational.
