# RiRi 6.0 Agent Registry Sync Helper — 2026-12-22

## Implemented

- Added `workers/preview/src/agents/registry-store.js`.
- It builds idempotent D1 upserts for the seven reviewed first-party agent specifications.
- New registry rows are inserted with `enabled=0`; an upsert intentionally does not overwrite an existing enabled flag.
- Capabilities and explicit per-agent input/output JSON schemas are stored as JSON. The contracts are defined for all seven agents; QA's output contract explicitly marks its current response as analysis-only and states that tests were not executed.
- The sync helper uses one D1 batch and is an explicit maintenance function only. It is not imported by the Worker router, not called at startup, and not exposed as an HTTP route.

## Tests

- Covers seven agent definitions, SQL conflict handling, disabled-by-default insertion, preserving existing enablement, JSON serialization, single-batch behavior and invalid input.
- No real D1 writes were made. Tests use a mocked D1 binding.
- Latest CI run: 72/72 tests passed, including the per-agent schema contract checks.

## Next safety gate

Before using this helper against staging:
1. Reconfirm the live `agent_registry` table columns and constraints.
2. Run a read-only comparison of existing registry rows.
3. Review the exact upsert statements.
4. Obtain explicit approval before executing any D1 batch.

Even after seeding, agents remain disabled until individually reviewed and enabled. QA model availability and live inference must be verified before enabling the QA agent. No provider spending or autonomous execution is activated by this helper.
