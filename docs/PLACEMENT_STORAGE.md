# Placement speaking recordings: storage and operations

Learner speaking recordings (placement Section 06) are stored on the backend server's local disk. This document covers
configuration, layout, backup, and the path to object storage later.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLACEMENT_STORAGE` | `local` | Storage provider. Only `local` exists today. |
| `PLACEMENT_UPLOAD_DIR` | `backend/uploads/placement/speaking` | Root folder for recordings. Must not be inside a publicly served folder. |
| `PLACEMENT_AUDIO_MAX_BYTES` | `15728640` (15 MB) | Largest accepted recording. Larger uploads get HTTP 413. |
| `PLACEMENT_MIN_FREE_BYTES` | `524288000` (500 MB) | Refuse new recordings (HTTP 507) when less free space than this remains. |

Set `PLACEMENT_UPLOAD_DIR` to an absolute path on the production server, on a disk with backups (see below).

## Layout

```
<PLACEMENT_UPLOAD_DIR>/
  <submissionId>/                     one folder per placement attempt (UUID)
    <random-uuid>.webm                generated filename; the browser's filename is never used on disk
    <random-uuid>.ogg
    <random-uuid>.m4a
```

MongoDB `placementaudios` documents hold the metadata: submission id, student id (account id, or empty for anonymous
learners), part (A, B, C, C1), turn (1–3), stored filename, relative path (`<submissionId>/<file>`), MIME type, size in
bytes, original filename (sanitized, metadata only), and upload time. A unique index on (submission, part, turn) makes
retries replace the earlier file.

## Validation

- Accepted types: `audio/webm`, `audio/ogg`, `audio/mp4` (base type; codec parameters are ignored).
- The file's own signature must match the declared type (WebM EBML header, Ogg `OggS`, MP4 `ftyp`). A renamed file is refused with HTTP 415.
- Size limit enforced by the request parser before the body is kept in memory.
- Part and turn are validated against the fixed set; submission ids must be UUIDs.
- Keys that would resolve outside the upload root are refused by the storage layer.

## Access

- Recordings are never served as static files. There is no public URL.
- Evaluators and administrators stream a recording through `GET /api/placement/admin/submissions/:id/audio/:part/:turn`,
  which requires a signed-in account with the `evaluator`, `administrator` or `super_admin` role.
- Responses carry `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- The learner's upload uses a per-attempt token (random, shown once, stored as a SHA-256 hash).

## Failure handling

- The learner's browser uploads each answer before moving on. If the upload fails, the learner stays on that turn with
  the recording kept and can retry. Retrying the same turn replaces the earlier file.
- Finalization is refused (HTTP 409, with the list of missing turns) until every answered turn has a stored recording.
  A submission is never marked complete without its audio.
- If the database is down, the attempt cannot be created or updated (HTTP 503). Recordings are not written without metadata.
- Writes are atomic: data goes to a `.partial` file and is renamed into place.

## Backup and restart safety

- Recordings live only on the disk at `PLACEMENT_UPLOAD_DIR`. Back that folder up together with the MongoDB database.
  Metadata without files (or files without metadata) cannot be used.
- Back up nightly at minimum, and keep a copy off the server. Recordings contain learners' voices and personal data.
- Restarts do not lose recordings: nothing is stored in temporary directories, and the process never deletes files
  except when a turn is re-recorded (the old file is removed after the new one is stored).
- Deployments must not clear `PLACEMENT_UPLOAD_DIR`. Do not delete existing folders during a deploy.
- The process user needs read and write permission on `PLACEMENT_UPLOAD_DIR`. The service checks write access and free
  space when a learner starts the speaking section, so a misconfigured server fails before the learner records.

## Git

`uploads/` is listed in `backend/.gitignore`. Never commit recordings.

## Disk space

Estimate: a 3-minute Opus/WebM recording is typically well under 2 MB. Plan for the expected cohort size times
roughly 6 recordings per learner (three parts, up to three turns each, plus any C1 follow-up). Monitor free space; the
service refuses new recordings below `PLACEMENT_MIN_FREE_BYTES`.

## Moving to object storage later

The exam, the upload endpoint and the evaluator API call only the storage interface in
`src/services/placementAudioStorage.js`: `check`, `save`, `open`, `remove`. To add S3 or another provider, implement
the same four methods in a new module, select it through `PLACEMENT_STORAGE`, and migrate existing files by copying
each `relativePath` to the new bucket. The metadata keeps the same keys, so no database rewrite is needed. No S3
integration exists yet.
