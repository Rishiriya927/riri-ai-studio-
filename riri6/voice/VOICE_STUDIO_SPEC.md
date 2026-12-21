# RiRi AI Voice Studio — 6.0 Implementation Plan

Status: provider discovery and manual UI proof-of-concept completed; application integration not yet implemented.

## Product goal

Add a first-class Voice Studio to RiRi AI Autonomous Business OS 6.0 for script-to-speech production, reusable character voices, audio preview, export, and auditable provider usage.

## Verified manual test

The user successfully generated Hindi speech in Google AI Studio's Speech Generation playground using the model shown in the UI as Gemini 3.8 Flash TTS (`gemini-3.8-flash-tts`). The playground exposed voice selection and filters for language, gender, pitch, style, and use case. The selected sample voice was Fola. The user reported liking the generated voice.

The user's current test did not establish a reliable audio-file download path, API entitlement, free API quota, or commercial-use terms. Do not claim these are verified. Do not assume the playground UI's voice catalogue (including its 2,000+ voice search) is available through the public API.

## Functional scope

1. Script editor with Hindi, English, and Hinglish input.
2. Provider/model selector, beginning with a Google Gemini TTS adapter behind a provider interface.
3. Voice age/presentation categories: Baby, Child, Young, Teen, Mature Adult, and Senior/Old. These are selectable target voice characteristics, not claims about a real speaker's age. Show only categories that the selected provider can genuinely support; where age is not a native provider filter, use curated voice metadata and clearly label it as an approximate voice character.
4. Voice selection and metadata filters only where supported by the selected provider/API, including language, gender/presentation, age category, accent, and use case when available.
5. Voice direction controls: style, emotion, pace, pitch, and pauses, mapped to provider-supported controls rather than pretending every provider supports every field.
6. Preview and generation state, with clear errors and retry handling.
7. WAV export first; MP3 only if a supported conversion path is implemented and tested.
8. Asset library/history with project, script, provider, model, voice ID, age category, duration, format, timestamps, and status.
9. Usage/cost ledger distinguishing free-tier usage, paid usage, and unknown/unpriced usage. Never label generation free unless current provider quota and billing conditions are verified.
10. Reusable character voice profiles for Baxter, Shayra, Roxy, and Jack. Profiles store provider voice identifiers, age category, and approved style presets, not copied provider voice assets.
11. Owner-visible provider configuration and usage controls.

## Architecture requirements

- Implement a provider-neutral TTS contract, e.g. `listVoices` (optional), `synthesize`, and provider capability metadata.
- Keep provider credentials server-side in Cloudflare Worker secrets; never expose API keys in browser code, logs, committed files, or generated snippets.
- Route synthesis through the 6.0 staging backend. Do not call the provider directly from the browser with a privileged key.
- Store generated audio in the 6.0 staging R2 bucket and metadata in the 6.0 staging D1 database after confirming existing schema conventions.
- Return a short-lived authorized download URL or a backend-mediated download. Validate MIME type, file size, ownership, and project permissions.
- Enforce rate limits, request-size limits, provider timeouts, retries only for safe transient failures, and idempotency keys.
- Record provider, model, voice, age category, character profile, estimated/actual usage, and request status in the audit/usage ledger.
- Treat age category as descriptive metadata unless a provider exposes a documented age control; never promise that a prompt can reliably transform a voice into a specific age.
- Require explicit owner approval for paid spend or any action that can incur charges beyond an explicitly configured budget.
- Keep RiRi 5.0 production untouched. Work only on branch `riri-6.0-development`; do not deploy to production.

## Export acceptance criteria

- A generated audio asset can be previewed in the app.
- WAV download produces a valid playable file with the correct MIME type and non-zero size.
- Export survives page refresh because the asset is persisted to staging R2 and its metadata is stored in D1.
- Failed generation and failed export show actionable errors and do not create false success records.
- Tests cover authorization, provider errors, invalid input, storage failure, and download access.

## Immediate engineering sequence

1. Inspect the current 6.0 app and staging Worker structure before coding UI or schema changes.
2. Identify existing audio/ElevenLabs abstractions and reuse the established provider gateway.
3. Add a provider capability/configuration record for Gemini TTS without hard-coding unsupported voice IDs or pricing.
4. Implement server-side synthesis and WAV persistence.
5. Add the Voice Studio UI and export flow.
6. Add automated tests and verify staging only.

## Security and release guardrails

- Never commit API keys, tokens, billing details, or user audio.
- Never enable billing or claim credits on the user's behalf.
- Do not change `main`, the production Worker `riri-ai-backend`, or the preserved `v5-backup-2026-12-21` tag.
- Do not deploy staging or production without the user's explicit approval.
