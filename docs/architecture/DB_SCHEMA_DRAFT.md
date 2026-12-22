# RiRi 6.0 — Database Schema Draft

**Branch:** `riri-6.0-development`  
**Status:** Architecture proposal only. No database has been created or connected.  
**Scope:** Proposed relational model for the RiRi AI Autonomous Business OS 6.0 product surface. Confirm against the actual Worker source, chosen identity provider, and Cloudflare bindings before writing migrations.

## 1. Design principles

- Keep user-owned content isolated by `user_id` and enforce ownership in every server-side query.
- Use stable IDs (UUIDs or equivalent opaque identifiers); do not use names as primary keys.
- Store timestamps in UTC and expose ISO 8601 timestamps at API boundaries.
- Store media bytes in object storage (for example, R2); keep object keys and metadata in the relational database.
- Keep provider usage/cost separate from internal RiRi credit movements.
- Treat the credit ledger and security audit events as append-only records.
- Never store passwords, API keys, access tokens, or raw payment-card data in application tables.
- Keep provider secrets in Worker secrets, not D1 or frontend code.

## 2. Proposed tables

### Identity and access

#### `users`
- `id` TEXT PRIMARY KEY
- `email` TEXT NOT NULL UNIQUE
- `display_name` TEXT
- `status` TEXT NOT NULL DEFAULT 'active' — constrained to active, suspended, deleted
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL

The authentication provider should own credential verification. This table stores the application profile and status, not password hashes unless a reviewed first-party auth design explicitly requires them.

#### `user_roles`
- `user_id` TEXT NOT NULL REFERENCES users(id)
- `role` TEXT NOT NULL — constrained to owner, admin, creator, viewer
- `created_at` TEXT NOT NULL
- PRIMARY KEY (`user_id`, `role`)

Role assignment must be server-controlled. Do not trust a role supplied by the browser.

### Creative workspace

#### `projects`
- `id` TEXT PRIMARY KEY
- `owner_user_id` TEXT NOT NULL REFERENCES users(id)
- `title` TEXT NOT NULL
- `description` TEXT
- `project_type` TEXT NOT NULL DEFAULT 'movie'
- `status` TEXT NOT NULL DEFAULT 'draft'
- `settings_json` TEXT NOT NULL DEFAULT '{}'
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL
- `deleted_at` TEXT

#### `stories`
- `id` TEXT PRIMARY KEY
- `project_id` TEXT NOT NULL REFERENCES projects(id)
- `title` TEXT NOT NULL
- `body` TEXT NOT NULL DEFAULT ''
- `language_code` TEXT NOT NULL DEFAULT 'en'
- `version` INTEGER NOT NULL DEFAULT 1
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL

#### `characters`
- `id` TEXT PRIMARY KEY
- `project_id` TEXT NOT NULL REFERENCES projects(id)
- `name` TEXT NOT NULL
- `species` TEXT
- `description` TEXT NOT NULL DEFAULT ''
- `visual_profile_json` TEXT NOT NULL DEFAULT '{}'
- `voice_profile_json` TEXT NOT NULL DEFAULT '{}'
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL

#### `scenes`
- `id` TEXT PRIMARY KEY
- `project_id` TEXT NOT NULL REFERENCES projects(id)
- `story_id` TEXT REFERENCES stories(id)
- `scene_order` INTEGER NOT NULL
- `title` TEXT
- `description` TEXT NOT NULL DEFAULT ''
- `prompt_text` TEXT
- `settings_json` TEXT NOT NULL DEFAULT '{}'
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL

Add a unique constraint on (`project_id`, `scene_order`) if scene order is intended to be unique within a project.

### Generation and media

#### `generation_jobs`
- `id` TEXT PRIMARY KEY
- `user_id` TEXT NOT NULL REFERENCES users(id)
- `project_id` TEXT REFERENCES projects(id)
- `scene_id` TEXT REFERENCES scenes(id)
- `job_type` TEXT NOT NULL — image, video, audio, music, other
- `provider` TEXT NOT NULL
- `provider_job_id` TEXT
- `status` TEXT NOT NULL — queued, submitted, processing, succeeded, failed, canceled
- `request_json` TEXT NOT NULL
- `result_asset_id` TEXT
- `idempotency_key` TEXT
- `error_code` TEXT
- `error_message_safe` TEXT
- `submitted_at` TEXT
- `completed_at` TEXT
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL

Use a unique index on (`user_id`, `idempotency_key`) where the idempotency key is not null. Never store provider credentials in `request_json`. Sanitize prompts and provider errors before logging.

#### `media_assets`
- `id` TEXT PRIMARY KEY
- `owner_user_id` TEXT NOT NULL REFERENCES users(id)
- `project_id` TEXT REFERENCES projects(id)
- `job_id` TEXT REFERENCES generation_jobs(id)
- `storage_provider` TEXT NOT NULL
- `object_key` TEXT NOT NULL
- `media_type` TEXT NOT NULL
- `mime_type` TEXT NOT NULL
- `size_bytes` INTEGER
- `width` INTEGER
- `height` INTEGER
- `duration_seconds` REAL
- `metadata_json` TEXT NOT NULL DEFAULT '{}'
- `created_at` TEXT NOT NULL

Do not store large media payloads or base64 data URLs in D1. Store the object in media storage and retain its key and metadata here.

### Credits and provider accounting

#### `credit_accounts`
- `user_id` TEXT PRIMARY KEY REFERENCES users(id)
- `balance_cached` INTEGER NOT NULL DEFAULT 0
- `updated_at` TEXT NOT NULL

The cached balance is a performance aid only. The ledger is authoritative.

#### `credit_ledger`
- `id` TEXT PRIMARY KEY
- `user_id` TEXT NOT NULL REFERENCES users(id)
- `job_id` TEXT REFERENCES generation_jobs(id)
- `entry_type` TEXT NOT NULL — grant, reserve, capture, refund, adjustment
- `amount` INTEGER NOT NULL
- `balance_after` INTEGER
- `reason_code` TEXT NOT NULL
- `idempotency_key` TEXT
- `created_by_user_id` TEXT REFERENCES users(id)
- `created_at` TEXT NOT NULL

Use append-only writes; corrections are new compensating entries, not updates/deletes. Define whether positive amounts add credits and negative amounts consume them, then enforce it consistently. Apply balance changes transactionally with ledger insertion.

#### `provider_usage`
- `id` TEXT PRIMARY KEY
- `user_id` TEXT NOT NULL REFERENCES users(id)
- `job_id` TEXT REFERENCES generation_jobs(id)
- `provider` TEXT NOT NULL
- `model` TEXT
- `usage_quantity` REAL
- `usage_unit` TEXT
- `provider_cost_minor` INTEGER
- `currency_code` TEXT
- `usage_status` TEXT NOT NULL
- `recorded_at` TEXT NOT NULL

Keep provider charges in integer minor currency units (for INR, paise) with an explicit currency code. Never derive actual provider cost from internal RiRi credits.

### Security and administration

#### `audit_events`
- `id` TEXT PRIMARY KEY
- `actor_user_id` TEXT REFERENCES users(id)
- `event_type` TEXT NOT NULL
- `target_type` TEXT
- `target_id` TEXT
- `outcome` TEXT NOT NULL
- `request_id` TEXT
- `ip_hash` TEXT
- `metadata_json` TEXT NOT NULL DEFAULT '{}'
- `created_at` TEXT NOT NULL

Append-only. Do not store passwords, tokens, full authorization headers, or unnecessary personal data in metadata. Define retention and access policy before enabling detailed IP-derived records.

## 3. Essential indexes

- `projects(owner_user_id, updated_at)`
- `stories(project_id, updated_at)`
- `characters(project_id, name)`
- `scenes(project_id, scene_order)`
- `generation_jobs(user_id, created_at)`
- `generation_jobs(status, updated_at)`
- `generation_jobs(provider, provider_job_id)`
- `media_assets(owner_user_id, created_at)`
- `credit_ledger(user_id, created_at)`
- `provider_usage(user_id, recorded_at)`
- `audit_events(actor_user_id, created_at)`
- `audit_events(event_type, created_at)`

## 4. Integrity and operational rules

1. Every project/story/character/scene/media/job read or write must verify the requesting user's ownership or an explicitly granted role.
2. Use database transactions for credit reservation/capture/refund and related job state changes.
3. Make generation submission idempotent so network retries do not create duplicate billable jobs.
4. Use explicit state transitions; terminal job states must not silently return to processing.
5. Use foreign keys and enable foreign-key enforcement in the database connection.
6. Add pagination to list APIs; do not return unbounded event, asset, or job collections.
7. Define deletion/export behavior for user data, including media-object cleanup and audit retention.
8. Add migrations with rollback/forward-recovery notes and test against a disposable development database.

## 5. Migration plan from the current frontend

The existing frontend audit found browser-local `localStorage` records for projects, stories, characters and scenes, plus IndexedDB use for imported Music Studio media. Before migrating:
- Inventory exact keys and record shapes from the current frontend source.
- Define a versioned export format and backup path.
- Build an importer that validates and maps legacy records to the tables above.
- Preserve original local data until server-side import is verified.
- Test duplicate imports, partial failures, large libraries and restore from backup.

## 6. Decisions required before implementation

- Confirm D1 is the selected relational database and identify the intended development binding.
- Confirm authentication provider and owner bootstrap process.
- Confirm whether RiRi credits are enabled for all users or only selected account types.
- Confirm media storage provider and object lifecycle/retention.
- Confirm supported project sharing/collaboration model.
- Confirm currency and provider-cost normalization rules.
- Confirm privacy, audit retention and account deletion requirements.

## 7. Explicit non-claims

This document does not mean D1 exists, tables have been created, authentication is implemented, or any production service has changed. It is a reviewable proposal only. The actual Worker source and deployment configuration must be inspected before implementation.
