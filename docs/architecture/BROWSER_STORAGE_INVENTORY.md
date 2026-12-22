# RiRi 6.0 — Browser Storage Inventory

**Branch:** `riri-6.0-development`  
**Source inspected:** `index.html` on this branch  
**Status:** Static source inventory. No browser profile or user data was accessed. No code or runtime storage was changed.

## 1. Confirmed localStorage keys

The source uses generic `read(key, defaultValue)` and `write(key, value)` helpers, so key names must be collected from their call sites as well as direct `localStorage` calls.

| Key | Observed purpose | Evidence / notes |
|---|---|---|
| `riri_project` | Current project name/settings object | Written from Project UI; read for backup and initial restore |
| `riri_storyText` | Story text | Included in backup export/import |
| `riri_movieNotes` | Movie notes | Included in backup export/import |
| `riri_characters` | Character records | Read and written by character UI; included in backup |
| `riri_scenes` | Scene records | Read and written by scene UI; included in backup |
| `riri_shayari_library` | Saved Shayari entries | Read/written by Shayari library; delete action rewrites list |
| `riri_music_song` | Music/song draft data | Written by Music Studio |
| `riri_music_album` | Music album data | Written by Music Studio |
| `riri_music_lyrics_parts` | Lyrics parts | Read/written by Music Studio |
| `riri_narrator_description` | Narrator profile description | Direct localStorage read/write |

**Important:** The generic helper can accept computed keys. The table lists all concrete key strings visible in the inspected source, but this is not a claim that no additional computed or runtime-generated key can exist.

## 2. IndexedDB inventory

The source declares:
- Database: `RiRiMusicLibrary`
- Version: `1`
- Object store: `tracks`

The database is opened through `indexedDB.open(MUSIC_DB_NAME, MUSIC_DB_VERSION)`. The upgrade handler creates the `tracks` store when it does not already exist.

The source inspection did not establish a complete media-record schema, every index, or every lifecycle operation. Those details must be inspected in the complete Music Studio implementation before writing a media migration.

## 3. Existing backup coverage observed

The backup export object includes:
- `project`
- `story`
- `movie`
- `characters`
- `scenes`

The import path restores those same five fields when present.

The inspected backup code does **not** show Shayari, Music Studio song/album/lyrics data, narrator profile description, or IndexedDB track binaries in that five-field backup object. Treat these as separate backup/migration gaps until confirmed by further source inspection.

## 4. Migration implications

1. Preserve legacy keys until an import has been validated and the user has a recoverable backup.
2. Add a versioned export format that explicitly covers all supported creative records.
3. Define schemas and validation for character, scene, Shayari, song, album, lyrics-part, and narrator-profile records.
4. Inspect the IndexedDB `tracks` object-store records and media handling before designing media-asset import.
5. Do not store binary media or base64 payloads in relational rows; use object storage if approved, and store metadata/object keys in the database.
6. Make import idempotent and report imported, skipped, and failed records.
7. Do not assume existing records are synchronized across devices; this source uses browser-local persistence.

## 5. Follow-up source inspection required

- [ ] Inspect all Music Studio IndexedDB transaction and record operations.
- [ ] Inspect exact object shapes written for songs, albums, lyrics, characters, scenes, and Shayari.
- [ ] Inspect export/import UI and error handling end-to-end.
- [ ] Check whether any other scripts or assets outside `index.html` write storage keys.
- [ ] Add migration fixtures from representative, anonymized sample records.
- [ ] Confirm user-facing behavior for missing, corrupt, and older-version backups.

## 6. Safety and scope

This inventory is based on static source code only. It does not read actual browser storage, access personal content, create a database, or migrate data. No Production Worker, production binding, secret, or `main` branch was modified.
