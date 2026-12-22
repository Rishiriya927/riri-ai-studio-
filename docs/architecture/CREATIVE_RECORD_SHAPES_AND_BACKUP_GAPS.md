# RiRi 6.0 — Creative Record Shapes and Backup Gap Review

**Branch:** `riri-6.0-development`  
**Source:** Static inspection of `index.html` on this branch  
**Status:** Source-derived notes and migration recommendations. No application code, browser data, database, or deployment was changed.

## 1. Record shapes visible at write call sites

These are the fields explicitly written by the inspected functions. They are not a complete validation schema; older records, optional fields, and records written by other versions may differ.

### Project — `riri_project`

Written as:
- `name`: current project-name input

### Story and movie text

The shared `saveText(titleId, textId, ...)` helper writes an object under `"riri_" + textId`:
- `title`: title input value
- `text`: text input value

Observed backup keys are `riri_storyText` and `riri_movieNotes`. Confirm the exact UI calls and historical values before treating the fields as a permanent contract.

### Character — `riri_characters`

Each new record contains:
- `name`: trimmed string
- `description`: text string
- `image`: image data URL string, or empty string

The image is read with `FileReader.readAsDataURL`, so the local record can contain a base64-encoded data URL. This has implications for export size and media migration.

### Scene — `riri_scenes`

Each new record contains:
- `number`: trimmed string
- `description`: text string
- `dialogue`: text string

### Shayari — `riri_shayari_library`

Each saved record contains:
- `title`
- `language`
- `style`
- `duration`
- `topic`
- `visual`
- `text`
- `savedAt`: ISO timestamp

The save function retains at most 100 entries by slicing the list before writing.

### Music song brief — `riri_music_song`

A single saved object contains:
- `title`
- `language`
- `type`
- `mood`
- `vocals`
- `mode`
- `duration`
- `brief`
- `prompt`
- `savedAt`: ISO timestamp

The source writes one object to this key, rather than an array-based song history.

### Music album brief — `riri_music_album`

A single saved object contains:
- `name`
- `tracks`: array of non-empty trimmed lines from the album-tracks input
- `savedAt`: ISO timestamp

### Lyrics part — `riri_music_lyrics_parts`

Each saved part contains:
- `songTitle`
- `partNumber`
- `role`
- `lyrics`
- `wordCount`
- `updatedAt`: ISO timestamp

A record is updated in place when a case-insensitive `songTitle` plus `partNumber` match exists; otherwise it is appended. Lyrics are limited to 53 words by the UI function.

### Narrator profile — `riri_narrator_description`

A plain string containing the trimmed narrator description.

## 2. IndexedDB track record

The Music Studio opens database `RiRiMusicLibrary`, version `1`, object store `tracks`, with key path `id` and an `addedAt` index.

The imported audio record is written with:
- `id`: generated UUID (with a timestamp/random fallback)
- `name`: uploaded file name
- `mimeType`: file MIME type, or `audio/unknown`
- `mediaType`: `audio`
- `sizeBytes`: file size
- `addedAt`: ISO timestamp
- `blob`: the File/Blob binary payload

The UI later reads `name`, `mimeType`, `sizeBytes`, `addedAt`, `mediaType`, and `blob`. The inspected import call stores audio as `mediaType: "audio"`; the renderer has a video branch, but the complete origin of any video record should be confirmed before migration support is promised.

## 3. Backup coverage gap

The current JSON backup export includes only:
- project
- story
- movie
- characters
- scenes

The corresponding import writes those same five fields. It does not include the observed Shayari, song brief, album brief, lyrics parts, narrator description, or IndexedDB track blobs.

**User impact:** a user relying only on the current backup file may not preserve those other creative records or imported music files. Do not tell users that the current backup is a full Studio backup.

## 4. Recommended 6.0 export format

Use a versioned envelope, for example:
- `format`: stable product identifier
- `schemaVersion`: integer
- `exportedAt`: ISO timestamp
- `project`
- `stories`
- `characters`
- `scenes`
- `shayariEntries`
- `musicSongBrief`
- `musicAlbumBrief`
- `lyricsParts`
- `narratorProfile`
- `mediaManifest`: metadata plus a separately packaged media-file reference

Do not place large media blobs in the JSON document. If a portable full backup is required, package media as separate files with checksums and a manifest, or use a documented object-storage export workflow.

## 5. Migration validation requirements

- Validate every record's type and required fields before import.
- Preserve original local IDs where available, or keep an explicit legacy-to-new ID mapping.
- Preserve character image data by extracting it into managed media storage and replacing inline data URLs with asset references only after successful upload and verification.
- Preserve imported music binaries and verify file size and checksum before marking media imported.
- Treat single-object keys (song brief, album brief, narrator profile) differently from list keys.
- Make imports idempotent and provide a report for imported, skipped, invalid, and failed records.
- Keep legacy browser data unchanged until the user confirms a verified backup and successful import.
- Do not silently discard unknown fields from older exports; either preserve them in a safe extension field or report them.

## 6. Outstanding questions

- What is the exact legacy project/story/movie UI mapping and historical data shape?
- Are any additional keys written by scripts outside this single HTML file?
- Are there existing track records with non-audio `mediaType` values?
- What maximum export size should the UI support?
- Should 6.0 support per-project multiple songs/albums, or preserve the current single-object key behavior during first migration?
- Which media storage service and retention policy will be approved?

## 7. Scope and safety

This document is based on source code, not a user's browser profile. It does not access actual localStorage or IndexedDB contents. No database migration, data deletion, Production Worker change, secret access, or `main` branch change occurred.
