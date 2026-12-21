# Database and API setup

1. Create a **new** Cloudflare D1 database for RiRi 6.0. Do not reuse or alter the RiRi 5.0 production database.
2. Replace `REPLACE_WITH_NEW_D1_DATABASE_ID` in the development Worker configuration with the new D1 database ID.
3. Apply `migrations/0001_initial.sql` to the new database.
4. Configure `OWNER_API_TOKEN` as a Cloudflare Worker secret. Never put its value in GitHub or source files.
5. Configure the Worker in a development environment first.

Apply migrations in order through `0007_voice_age_categories.sql` when setting up the voice-profile feature. Migration `0007` is additive and must run after `0006`; do not edit or re-run already applied migrations. It adds descriptive voice age categories (baby, child, young, teen, mature adult, senior) to saved voice-selection metadata.\n\nApply migrations in order through `0007_voice_age_categories.sql` when setting up the voice-profile feature. Migration `0007` is additive and must run after `0006`; do not edit or re-run already applied migrations. It adds descriptive voice age categories (baby, child, young, teen, mature adult, senior) to saved voice-selection metadata.\n\nThe current token check is a starter gate, not a complete identity system. Before production, implement proper owner authentication, session lifecycle, MFA, CSRF protection where applicable, rate limiting, origin policy, audit coverage and secret rotation. The health endpoint intentionally reveals only service/environment status.
