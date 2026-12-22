# RiRi 6.0 — Backup and Restore Architecture

**Branch:** `riri-6.0-development`  
**Status:** Design proposal. No backup implementation, database, bucket, or deployment has been created or changed.

## 1. Goals

RiRi 6.0 backup and restore must protect a user's creative work across projects and supported Studio modules. It must make the backup scope visible, validate files before restore, avoid destructive overwrite by default, and provide a clear recovery report.

The current frontend source has a limited JSON backup containing project, story, movie notes, characters, and scenes. The source inspection also identified other local records and an IndexedDB media library that are not included in that backup. See `BROWSER_STORAGE_INVENTORY.md` and `CREATIVE_RECORD_SHAPES_AND_BACKUP_GAPS.md`.

## 2. Backup types

### A. Portable project backup

A user-initiated export for one selected project:
- Project metadata and settings.
- Stories and story versions supported by the selected export version.
- Characters and scene records.
- Linked creative records (Shayari, song briefs, album briefs, lyrics parts) when associated with that project.
- Media manifest with metadata and stable asset references.
- Export metadata and integrity checksums.

### B. Account backup

An owner/user data export across all projects the requesting account is authorized to access:
- All project-level content above.
- User preferences that are explicitly declared exportable.
- Account-owned media manifest.
- Exportable generation history metadata, excluding secrets and sensitive provider payloads.

Do not include credentials, sessions, access codes, provider API keys, raw authorization headers, or internal security secrets.

### C. Recovery snapshot

A server-side operational snapshot managed by the platform, separate from user downloads. Its retention, encryption, access, and restore procedure must be defined by the selected database and object-storage providers. Never imply that a user download is a disaster-recovery snapshot.

## 3. Versioned portable format

Use a versioned manifest envelope. Suggested logical shape:

- `format`: `riri-backup`
- `schemaVersion`: integer
- `backupId`: opaque unique ID
- `scope`: project or account
- `createdAt`: UTC ISO 8601 timestamp
- `appVersion`: RiRi version string
- `contents`: record collections and metadata
- `mediaManifest`: media metadata and package paths/object references
- `integrity`: algorithm and checksum entries

The manifest must declare whether media binaries are included, omitted, or represented by remote references. A backup must never silently claim to be complete if media files are missing.

## 4. Media packaging and integrity

- Keep large media binaries out of the JSON manifest.
- For downloadable portable backups, package the manifest and media files in a documented archive format.
- Give each packaged media item a stable relative path, MIME type, byte size, and SHA-256 checksum.
- Reject absolute paths, parent-directory traversal, duplicate archive paths, and unexpected file types during import.
- Verify file size and checksum before accepting a media item.
- If media is omitted due to size or policy, list it explicitly in the export report.
- For server-side assets, export only assets the requesting user is authorized to access.

Character images are currently stored as data URLs in local character records; migration should extract them to managed media assets only after successful upload and verification. Imported music tracks are stored as IndexedDB Blob records in the current frontend; preserve those binaries through a media package or approved object-storage export.

## 5. Restore modes

Offer clear restore modes and explain their consequences:

1. **Merge (recommended default):** add missing records and update only when the user explicitly selects conflict behavior.
2. **Restore as a new project:** create new project and record IDs while retaining a legacy-ID mapping.
3. **Replace selected project:** destructive and requires explicit confirmation plus a pre-restore snapshot/backup.
4. **Account-level restore:** owner-authorized operation with a detailed preview and explicit confirmation.

Never silently replace all user data. Never delete local or server data just because an imported backup omits a category.

## 6. Import validation pipeline

1. Check upload size and accepted archive/JSON format.
2. Parse the manifest without executing embedded content.
3. Validate format identifier and supported schema version.
4. Validate record counts, required fields, data types, and maximum field lengths.
5. Check project relationships and ownership mapping.
6. Reject unsafe archive paths and unsupported media types.
7. Verify media checksums and sizes.
8. Show a preview: records to add, update, skip, and reject; media included and missing.
9. Require confirmation for overwrite or replace operations.
10. Import in dependency order with an import ID and idempotency protection.
11. Return a report with counts and sanitized errors.
12. Keep source backup and existing records intact until the user verifies the result.

## 7. Idempotency and conflict handling

- Assign each backup a `backupId` and each record a stable export identifier.
- Store import history with user, backup ID, start/completion time, and outcome.
- Re-importing the same backup must not duplicate already imported records.
- Detect conflicts using stable IDs and updated timestamps/version numbers.
- Do not use record names alone as identity.
- Allow the user to skip, keep existing, or create a copy where a conflict exists.
- Make retries safe after partial network failure.

## 8. Security and privacy

- Require authenticated access for account backup and restore.
- Enforce per-project ownership and role checks server-side.
- Use short-lived, scoped media download/upload URLs where appropriate.
- Encrypt backups in transit and at rest using provider-supported controls.
- Avoid exposing backup URLs publicly; expire temporary links.
- Exclude secrets, credentials, tokens, and sensitive internal configuration.
- Log security-relevant export/restore events without logging content or secrets unnecessarily.
- Define retention, user deletion, and backup expiry policies before launch.
- Owner-level full-account restore must require step-up authentication if supported by the selected identity system.

## 9. User experience requirements

The Backup & Restore UI should show:
- Backup scope (selected project or whole account).
- Included categories and media inclusion status.
- Estimated item count and file size when available.
- Backup creation time and format version.
- Download/export progress and actionable failure messages.
- Restore preview and conflict counts.
- Explicit confirmation for destructive restore.
- Final report: imported, updated, skipped, failed, and missing-media counts.

Do not show “Backup complete” until the manifest and all declared media files have been successfully written and integrity checks pass.

## 10. Test plan

- Export and restore a project with stories, characters, scenes, Shayari, and music briefs.
- Export and restore character images and imported audio binaries.
- Restore a backup with media intentionally omitted and confirm missing media is reported.
- Reject unsupported schema versions and malformed manifests.
- Reject archive path traversal and checksum mismatch.
- Re-import the same backup and confirm idempotency.
- Test conflict choices without unintended overwrite.
- Simulate interruption during media upload and database import.
- Confirm a user cannot export or restore another user's project.
- Confirm owner-only account restore is denied to ordinary users.
- Confirm secrets and access tokens never appear in exported files or logs.
- Verify that a failed restore leaves the original data recoverable.

## 11. Decisions required before implementation

- Confirm archive format and maximum backup size.
- Confirm database and object-storage products; D1/R2 remain proposals until verified.
- Decide whether project and account exports include generation prompts and job history.
- Define media retention and backup expiry.
- Define conflict resolution UX and account-level restore permissions.
- Confirm encryption and step-up authentication capabilities.
- Define compatibility support window for older backup schema versions.

## 12. Current boundaries

This is an architecture proposal based on source inspection. It does not establish that server-side backup, D1, R2, authentication, or scheduled snapshots exist. Implementation must wait until the actual Worker source and development resources are inspected and isolated. Do not modify `main` or the Production Worker `riri-ai-backend`.
