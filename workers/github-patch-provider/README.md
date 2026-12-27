# RiRi 6.0 GitHub Patch Provider

Dedicated service-binding-only Worker for applying exact owner-approved patches to the single allowlisted repository and branch:
- Repository: `Rishiriya927/riri-ai-studio-`
- Branch: `riri-6.0-development`
- Files: existing files under `workers/preview/src/`, excluding `auth/` and `agents/`
- Maximum 8 files and 12 KiB unified diff.

The provider re-reads the branch HEAD, verifies the patch digest and exact changed-file set, applies context-checked unified diff hunks, creates Git blobs/tree/commit with the approved HEAD as parent, then updates the branch ref with `force: false`. A concurrent branch advance causes the ref update to fail rather than overwrite it.

## Required secret

Set `GITHUB_TOKEN` only on this Worker using a fine-grained GitHub token restricted to this repository and the minimum required Contents read/write permission. Never put the token in source, Wrangler vars, logs, or the preview Worker.

## Deployment boundary

The source and Wrangler service binding are code-only. Deploying either Worker and setting `GITHUB_TOKEN` are separate owner-approved operational steps. Until both are configured, the preview API intentionally returns `patch_provider_not_configured` / provider unavailable and no patch can be applied.
