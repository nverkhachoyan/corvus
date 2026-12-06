# Podcast Generation (Two-Host Audio Overviews)

**Issue:** [#8 — Podcast generation (two-host TTS + ffmpeg + job queue)](https://github.com/nverkhachoyan/corvus/issues/8)

NotebookLM-style two-host audio overviews generated from selected notebook sources, grounded with Corvus citations, synthesized via Gemini multi-speaker TTS, and stitched/mastered with `ffmpeg` in a lightweight background job queue.

---

## 1. Architecture & Pipeline

Keep generation split into three deterministic stages executed by an in-process background runner modeled on [`apps/server/src/ingest.ts`](../../apps/server/src/ingest.ts):

```text
Request (UI dialog or Chat)
  └─▶ SQLite `podcasts` row (status: queued)
        └─▶ PodcastRunner (in-process FIFO queue, concurrency = 1)
              1. scripting    ─▶ Scoped read-only LLM pass ─▶ structured two-host script + verified citations
              2. synthesizing ─▶ Chunked Gemini multi-speaker TTS ─▶ 24 kHz 16-bit mono PCM chunks
              3. stitching    ─▶ `ffmpeg` concat + EBU R128 loudnorm + MP3 encode ─▶ `ready`
```

### Design choices

- **Dedicated `podcasts` table instead of `artifacts`:** [`artifacts.ts`](../../apps/server/src/generators/artifacts.ts) is built around synchronous quiz/flashcard payloads, `attempts`, and `flashcard_schedule`. Podcasts have an asynchronous multi-stage lifecycle, progress counters, binary audio files on disk, and an audio player + transcript view.
- **Provider-agnostic script generation:** Reuse Corvus's existing configured `ChatProvider` (`claude`, `codex`, `gemini`, or `grok`) with read-only source tools so scripts benefit from `book_toc`, `search`, `read`, `list_annotations`, `list_study_log`, and `recent_changes` (with optional Gemini REST fallback if no CLI provider is installed). Use `GEMINI_API_KEY` specifically for Gemini multi-speaker TTS.
- **Chunked TTS + resumable retries:** Split scripts into segments of ~8–12 turns (~1,500–2,500 characters) at topic/chapter boundaries before calling Gemini TTS. This avoids single-call duration/context limits, surfaces per-chunk progress, allows clean `AbortSignal` cancellation between chunks, and lets a failed job resume from cached `script_json` and any already-synthesized PCM chunks.

---

## 2. Configuration, Environment & Capabilities

- **[`apps/server/src/config.ts`](../../apps/server/src/config.ts):**
  - Load local `.env` if present (e.g., Node 24's `process.loadEnvFile` when `.env` exists and vars aren't already set in the environment, or `--env-file-if-exists=.env` in dev scripts).
  - Extend `Config` / `loadConfig()`:
    - `geminiApiKey`: `env.GEMINI_API_KEY || env.GOOGLE_API_KEY || null`
    - `geminiTtsModel`: `env.CORVUS_GEMINI_TTS_MODEL ?? 'gemini-2.5-flash-preview-tts'`
    - `ffmpegBin`: `env.CORVUS_FFMPEG_BIN ?? 'ffmpeg'`
    - `ffprobeBin`: `env.CORVUS_FFPROBE_BIN ?? 'ffprobe'`
- **Capability probe:**
  - Cached detection checking both `geminiApiKey !== null` and `execFile(ffmpegBin, ['-version'])`.
  - Expose `capabilities.podcast: { available: boolean; reason: string | null }` on `StatusDto` in [`packages/shared/src/index.ts`](../../packages/shared/src/index.ts) so the UI disables/explains unavailable podcast generation cleanly (matching [`notebook-overview.ts`](../../apps/server/src/notebook-overview.ts)).
- **Deployment ([`scripts/deploy/corvus.service`](../../scripts/deploy/corvus.service)):**
  - Load secrets via `EnvironmentFile=-%h/.config/corvus/env` (`chmod 600`) rather than committing credentials to git.

---

## 3. Data Model & File Storage

### SQLite Migration (`apps/server/src/store/migrations/0024-podcasts.sql`)

Additive migration (safe for forward-only deploys per [`docs/deploy.md`](../deploy.md)):

```sql
CREATE TABLE podcasts (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(
    status IN ('queued', 'scripting', 'synthesizing', 'stitching', 'ready', 'failed', 'cancelled')
  ),
  stage_detail TEXT,
  progress_done INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  scope_json TEXT NOT NULL,
  options_json TEXT NOT NULL,
  script_json TEXT,
  provenance_json TEXT NOT NULL DEFAULT '[]',
  audio_file TEXT,
  duration_sec REAL,
  bytes INTEGER,
  model TEXT,
  tts_model TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX idx_podcasts_notebook ON podcasts(notebook_id, created_at DESC);
```

### Audio Files on Disk

- Store final audio under `<data dir>/notebooks/<notebookId>/podcasts/<podcastId>/audio.mp3`, with transient PCM chunks in `tmp/` inside that directory (cleaned up upon completion, cancellation, or deletion).
- Because `deleteNotebook` in [`apps/server/src/http/app.ts`](../../apps/server/src/http/app.ts) already calls `removeNotebookDir(deps.notebooksDir, notebook.id)` ([`notebook-cover.ts`](../../apps/server/src/notebook-cover.ts)), deleting a notebook automatically removes its podcast audio directories.

---

## 4. Backend Modules (`apps/server/src/`)

1. **`podcasts.ts` (Persistence & Path Safety)**
   - CRUD helpers (`createPodcast`, `getPodcast`, `listPodcasts`, `updatePodcast`, `deletePodcast`).
   - Safe directory helpers (`podcastsDirFor`, `podcastDir`, `podcastAudioPath`) enforcing ID validation matching `notebookDir` in [`notebook-cover.ts`](../../apps/server/src/notebook-cover.ts).
   - Live provenance staleness check reusing `resolveLiveVersions` as used for artifacts in [`apps/server/src/http/app.ts`](../../apps/server/src/http/app.ts).

2. **`podcast-script.ts` (Grounded Script Generation)**
   - Run a headless `provider.turn()` with the notebook's resolved default model ([`settings.ts`](../../apps/server/src/settings.ts)) and a **read-only** `createToolContext` (excluding `edit_file`, `write_file`, and write `git` commands) so the model reads actual chapters, annotations, open misconceptions, or recent git changes.
   - Validate script output with Zod:
     - `title` (`<= 120` chars), `summary` (2–3 sentences)
     - `chapters`: `Array<{ title: string; turnIndex: number }>`
     - `turns`: `Array<{ speaker: 'Host1' | 'Host2'; text: string; citations?: string[] }>`
   - Length presets:
     - `short` (~3–5 min, ~18–25 turns)
     - `standard` (~7–10 min, ~35–50 turns)
     - `deep` (~12–16 min, ~60–80 turns)
   - Prompt rules enforce natural spoken dialogue (no markdown formatting, no verbatim code blocks read character-by-character, two distinct host personas: big-picture synthesizer + technical deep-diver).
   - Validate every `citations` ref via `checkCitations()` in [`apps/server/src/generators/citations.ts`](../../apps/server/src/generators/citations.ts) to build `provenance_json` (filtering invalid refs or triggering one repair retry before TTS).

3. **`podcast-tts.ts` (Gemini Multi-Speaker TTS Client)**
   - Partition `script.turns` into chunks of ~8–12 turns (respecting chapter boundaries and a ~2,000-char ceiling).
   - Call Gemini Developer API REST endpoint using Node's built-in `fetch` (no extra runtime dependencies):
     - `POST https://generativelanguage.googleapis.com/v1beta/models/${ttsModel}:generateContent`
     - Header: `x-goog-api-key: <GEMINI_API_KEY>` (never in query string so keys don't appear in logs)
     - `generationConfig.responseModalities: ['AUDIO']`
     - `generationConfig.speechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs` mapping both speaker aliases to prebuilt Gemini voices (e.g., `Kore`, `Puck`, `Charon`, `Fenrir`, `Aoede`, `Zephyr`).
     - Prepend a consistent brief style directive so voice tone and pacing remain stable across chunks.
   - Decode base64 `inlineData.data` (`audio/L16;codec=pcm;rate=24000`) to `tmp/chunk-NNN.pcm`. Compute exact chunk durations (`bytes / (sampleRate * 2)`) to compute chapter/turn timestamp offsets for the UI player.
   - Retry transient `429` / `5xx` responses with bounded exponential backoff; respect `AbortSignal`.

4. **`podcast-audio.ts` (`ffmpeg` / `ffprobe` Mastering)**
   - Run `execFile(ffmpegBin, args)` and `execFile(ffprobeBin, args)` with argument arrays only (no shell strings, per [`AGENTS.md`](../../AGENTS.md)).
   - Concatenate raw PCM chunks (`-f s16le -ar 24000 -ac 1`) with brief ~250 ms inter-chunk silence, apply `loudnorm=I=-16:TP=-1.5:LRA=11`, and encode via `libmp3lame` (`-b:a 128k`, mono) to `audio.mp3.tmp`, then atomically rename to `audio.mp3`.
   - Probe final `duration_sec` with `ffprobe` (`-v error -show_entries format=duration -of json`) and `stat()` for `bytes`.

5. **`podcast-runner.ts` (Lightweight Background Job Queue)**
   - Single-process FIFO queue backed by SQLite `podcasts` rows (`createPodcastRunner`), processing 1 job at a time.
   - **Startup recovery** in [`apps/server/src/http/serve.ts`](../../apps/server/src/http/serve.ts): mark any row left mid-flight (`scripting`, `synthesizing`, `stitching`) from an earlier crash/restart as `failed` (`"Interrupted by server restart"`, keeping `script_json` and finished chunks for Retry), and re-enqueue any `queued` rows.
   - **Shutdown cleanup** in [`apps/server/src/http/serve.ts`](../../apps/server/src/http/serve.ts): abort active `AbortController` and `await podcastRunner.idle()`.

6. **Optional Agent Tool (`create_podcast`)**
   - Add `create_podcast` (`readOnly: false`) in [`apps/server/src/agent/tools.ts`](../../apps/server/src/agent/tools.ts) and brief instructions in [`apps/server/src/agent/prompt.ts`](../../apps/server/src/agent/prompt.ts) so users can also request podcasts from chat (e.g., _"Make a podcast about my #confused passages in ch06"_).

---

## 5. HTTP API & Shared DTOs

- **Shared DTOs** in [`packages/shared/src/index.ts`](../../packages/shared/src/index.ts):
  - `PodcastStatus`, `PodcastLength`, `PodcastVoice`, `PodcastTurn`, `PodcastChapter`, `PodcastSummaryDto`, `PodcastDto`, `CreatePodcastRequest`.
- **Routes** in `apps/server/src/http/podcasts.ts`, mounted in [`apps/server/src/http/app.ts`](../../apps/server/src/http/app.ts):
  - `GET /api/notebooks/:notebookId/podcasts` — list notebook podcasts (newest first, with `staleFiles`).
  - `POST /api/notebooks/:notebookId/podcasts` — validate request with Zod, insert `queued` row, enqueue in `PodcastRunner`, return `202` `PodcastDto`.
  - `GET /api/podcasts/:id` — full `PodcastDto` (status, progress, script, chapters, provenance with live staleness, audio metadata).
  - `POST /api/podcasts/:id/cancel` — abort active job or remove from queue; marks `cancelled`.
  - `POST /api/podcasts/:id/retry` — re-enqueue a `failed` or `cancelled` job (reusing `script_json` and finished chunks unless `regenerateScript: true`).
  - `DELETE /api/podcasts/:id` — cancel if active, delete DB row and audio folder.
  - `GET /api/podcasts/:id/audio` — stream `audio.mp3` with **HTTP `Range` (`206 Partial Content`, `Accept-Ranges: bytes`)** via `createReadStream(path, { start, end })` for scrubbing/seeking on desktop and iOS Safari, plus `?download=1` (`Content-Disposition: attachment`).

---

## 6. Web UI (`apps/web/src/`)

- **API & State:**
  - `apps/web/src/api/podcasts.ts`, query keys in [`keys.ts`](../../apps/web/src/api/keys.ts), and client calls in [`client.ts`](../../apps/web/src/api/client.ts). Poll `usePodcasts(notebookId)` / `usePodcast(id)` every `1_500 ms` while any job has an active status (`queued | scripting | synthesizing | stitching`), matching [`api/ingest.ts`](../../apps/web/src/api/ingest.ts).
  - `apps/web/src/state/podcastPlayer.ts` (Zustand store managing active `<audio>` playback so audio keeps playing across Reader/Chat navigation via a compact persistent mini-player in [`Shell.tsx`](../../apps/web/src/app/Shell.tsx)).
- **Library & Generation Dialog:**
  - Add **+ Audio** in [`LibraryPanel.tsx`](../../apps/web/src/features/library/LibraryPanel.tsx) and a **Podcasts** list showing live stage/progress for active jobs and duration/age for completed episodes.
  - Add `PodcastDialog.tsx` (opened via [`dialogs.ts`](../../apps/web/src/state/dialogs.ts) / [`DialogHost.tsx`](../../apps/web/src/app/DialogHost.tsx) using Base UI `Dialog` and `ChoiceGroup`, matching [`GenerateDialog.tsx`](../../apps/web/src/features/library/GenerateDialog.tsx)):
    - Length (`Short`, `Standard`, `Deep`)
    - Sources (`All sources` or specific source)
    - Focus / topic textarea
    - Voice pair preset (`Kore & Puck`, `Aoede & Charon`, etc.)
- **Podcast View (`#/n/:id/podcast/:podcastId`):**
  - `apps/web/src/features/podcasts/PodcastView.tsx` (plus `podcast.logic.ts` for timestamp/chapter helpers):
    - Active job view: stage stepper (`Writing script` → `Synthesizing audio (done/total)` → `Mastering`) + **Cancel**.
    - Ready view: Play/Pause, `-15s` / `+30s`, seekable scrubber, `1x / 1.25x / 1.5x / 2x` speed selector, Download MP3, chapter jump pills, and speaker-attributed transcript with clickable citation chips opening in the Reader/File rail via [`useOpenRef.ts`](../../apps/web/src/features/reader/useOpenRef.ts).
    - Failed/cancelled view: error detail + **Retry** / **Regenerate** / **Delete**.
- **Docs:**
  - Update [`docs/design.md`](../design.md), [`docs/ui.md`](../ui.md) (remove `podcasts` from the out-of-scope list), [`docs/ui/library.md`](../ui/library.md), and add `docs/ui/podcast.md`.

---

## 7. Verification Plan

- **Server tests** (with mocked `fetch` and stubbed `ffmpeg`/`ffprobe`):
  - `podcasts.test.ts`: migration `0024-podcasts.sql` on fresh & existing DBs, CRUD, notebook cascade cleanup, path guards.
  - `podcast-script.test.ts`: script Zod validation, citation checking, turn chunking.
  - `podcast-tts.test.ts`: Gemini multi-speaker payload, `audio/L16` base64 decoding, `429`/`5xx` retry, `AbortSignal` cancellation.
  - `podcast-audio.test.ts`: `ffmpeg`/`ffprobe` `execFile` argument construction.
  - `podcast-runner.test.ts`: FIFO queue, startup recovery, retry from cached script/chunks, shutdown cancellation.
  - `http/podcasts.test.ts`: HTTP routes, `Range` `206` byte serving, error statuses.
- **Web tests:**
  - Unit tests for `podcast.logic.ts` and browser tests for the Library progress state, generation dialog, and player view.
- Run `pnpm check` (Biome + typecheck + workspace tests) before committing.

---

## 8. Required Tokens & Environment Variables

1. **`GEMINI_API_KEY`** _(required)_ — Gemini Developer API key from Google AI Studio for Gemini multi-speaker TTS (`GOOGLE_API_KEY` is also accepted as a fallback).
2. **`CORVUS_GEMINI_TTS_MODEL`** _(optional)_ — Defaults to `gemini-2.5-flash-preview-tts` (can be set to `gemini-2.5-pro-preview-tts`).
3. **`CORVUS_FFMPEG_BIN` / `CORVUS_FFPROBE_BIN`** _(optional)_ — Defaults to `ffmpeg` / `ffprobe` on `PATH`.
