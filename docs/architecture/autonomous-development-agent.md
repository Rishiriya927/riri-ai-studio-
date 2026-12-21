# RiRi 6.0 Autonomous Development Agent

## Status

Architecture baseline for the daily, approval-gated development workflow. The first execution mechanism is a scheduled ChatGPT automation using the connected GitHub integration. GitHub Actions remains the source of truth for CI.

## Scope and safety boundary

- Repository: `Rishiriya927/riri-ai-studio-`
- Working branch: `riri-6.0-development`
- Review target: draft pull request #2 against `main`
- Never push development work to `main`.
- Never merge or deploy. A human must review and approve the pull request.
- Never modify the RiRi 5.0 production Worker `riri-ai-backend`, production data, or production resources.
- Never provision cloud resources, apply database migrations, modify secrets/permissions, incur paid-provider costs, publish externally, or perform destructive operations without explicit approval.

## Daily execution loop

1. Read the branch state, roadmap, open PRs, recent commits, and latest CI results.
2. Select one small, highest-priority unfinished task.
3. Inspect the affected code and existing tests before editing.
4. Implement the change on `riri-6.0-development` only.
5. Add/update unit, integration-mock, and negative tests as appropriate; document limitations.
6. Commit the change to the development branch.
7. Verify the GitHub Actions run for the exact commit SHA. If it fails, inspect logs and attempt a bounded fix.
8. Update the draft PR with a concise summary and validation evidence.
9. Report exact commit SHA, changed files, test commands/results, CI URL/status, blockers, and next task.

## Approval gates

The agent may make ordinary source, test, and documentation changes on the development branch and update the draft PR. It must stop and request explicit approval before merging, deploying, applying migrations, changing credentials or repository permissions, provisioning resources, spending money, publishing content, or touching production systems/data.

## Components

- **Scheduler:** daily ChatGPT automation starts a bounded development turn.
- **GitHub integration:** reads repository files and PR/commit metadata; writes only to the development branch; keeps review in a draft PR.
- **CI:** GitHub Actions validates each pushed commit. CI success is not proof of live Cloudflare integration.
- **Human review:** draft PR is the approval boundary; no automatic merge or deployment.
- **Reporting:** each run records commit SHA, files, tests, CI result, blockers, and next task in its run report.

## Execution-window limitation

The daily automation is scheduled once per day. The six-hour value is a requested maximum work window, not a guaranteed continuous runtime. The scheduler does not reserve a six-hour computer session; actual work is limited by the execution time and tool availability of each run. If longer uninterrupted execution is required, a separately provisioned runner/agent with explicit infrastructure and cost approval will be needed.

## Current verification baseline

- Latest verified CI commit: `53b73f0aefa6eee4902ef9ad1f20a9a71d4524fd`
- GitHub Actions run: #146 — success.
- Draft review PR: #2 — open, not merged.
