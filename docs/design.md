# Design

This is the v1 architecture. It covers only what the [v1 scope](vision.md#v1-scope)
needs. Changing a decision recorded in an [ADR](adrs/) requires a new ADR.

## Shape

One Node process on the machine that holds the study repo. It binds to
`127.0.0.1` and is reached over an SSH tunnel or Tailscale.

```text
 Browser ──HTTP/SSE──▶ ┌──────────────── apps/server ────────────────┐
                       │ http ──▶ agent ──tools──▶ sources ◀── watcher│
                       │            │                 │        + git  │
                       │            ▼                 ▼               │
                       │        generators          index (FTS5)      │
                       │            │                 │               │
                       │            └──────▶ store ◀──┘               │
                       └───────── data/corvus.db, data/uploads/ ──────┘
                                     │
                                  Gemini (via the AI SDK)
```

No queue, no worker process, no separate packages until a second consumer exists.

## Modules (`apps/server/src/`)

| Module        | Owns                                                                  | Depends on                                |
| ------------- | --------------------------------------------------------------------- | ----------------------------------------- |
| `sources/`    | `Source` interface, git and folder implementations, refs, path safety | —                                         |
| `index/`      | chunking, FTS5 indexing, incremental re-index, search                 | `sources`, `store`                        |
| `agent/`      | system prompt, workspace digest, tools, chat loop                     | `sources`, `index`, `store`, `generators` |
| `generators/` | quiz and flashcard generation, schemas, provenance                    | `sources`, `index`, `store`               |
| `store/`      | SQLite connection, migrations, queries                                | —                                         |
| `http/`       | routes, SSE streaming, serving the web build                          | everything above                          |

Dependencies point one way. `sources` and `store` know nothing about the agent.

## Sources and refs

Everything outside `sources/` addresses content by **ref**, never by absolute path:

```text
<sourceId>:<relative/path>[#L<start>-<end>]
sysprog:exercises/chapter05/last-buffered/last.c#L40-72
notes:linking-cheatsheet.md
```

```ts
interface Source {
  readonly id: string
  readonly kind: 'git' | 'folder'
  list(glob?: string): Promise<Entry[]>
  read(path: string, range?: LineRange): Promise<string>
  version(path: string): Promise<string> // git blob hash or sha256
  changesSince?(marker: string): Promise<Changes> // git only
}
```

- **Git source:** a working tree on disk. Files are read live; versions come
  from `git hash-object`/`git ls-files -s`; history from `git log`/`git diff`
  via `execFile` (never a shell string).
- **Folder source:** a plain directory. Uploaded Markdown goes to
  `data/uploads/`, which is registered as a folder source named `notes`.
- **Path safety** is enforced once, in `sources/`: refs resolve inside the
  root, `..` is rejected, and symlinks that leave the root are not followed.
- **Filtering:** `.gitignore`, plus per-source include/ignore globs and a
  per-file size limit stored with the source.
- **Roles:** each source maps globs to a role (`reference`, `work`,
  `progress`), so search can tell book text from your own code. They're stored
  in SQLite; a manifest file inside the study repo is a parking-lot idea.

## Index

- **Chunking:** Markdown by heading (keeping the heading path); C and other
  code by top-level block (brace matching is enough to start); everything else
  by fixed line windows. Each chunk keeps `ref`, line range, `version` and role.
- **Search:** one FTS5 table with the `trigram` tokenizer, so identifiers like
  `st_ino` and `utmp` match. Results are ranked with `bm25`. See ADR-0002.
- **Incremental:** the watcher (chokidar) reports paths; a path is re-chunked
  only if its version changed. On startup, compare stored versions with the
  tree to catch changes made while Corvus was down.
- The index is derived data and can be rebuilt from sources at any time.

## Agent

Each chat turn runs a tool loop through the AI SDK, streamed to the browser.

**Tools** (all read-only except `generate`, which writes only to Corvus's store):

| Tool                             | Returns                                              |
| -------------------------------- | ---------------------------------------------------- |
| `search(query, roles?, limit?)`  | ranked chunks with refs and snippets                 |
| `read(ref)`                      | live file text, line-numbered, capped in size        |
| `list(ref)`                      | directory entries                                    |
| `recent_changes(since?)`         | commits (message + file stats) and uncommitted files |
| `generate(kind, scope, options)` | runs a generator and returns the artifact id         |

**Workspace digest:** built in code at the start of each thread, with no model
call. It holds commits since the thread's last-seen SHA, uncommitted files, and
the newest progress notes (files with the `progress` role). It goes into the
system prompt and stays small: messages and stats, no diffs.

**Continuity:** threads and messages are stored. Past messages are indexed as a
built-in `chats` source so the agent can search earlier discussions.

**Model:** Gemini through the Vercel AI SDK, with model ids set by environment
variables. One API key for v1.

## Generators

Each generator is the same pipeline:

```text
scope ─▶ gather context ─▶ structured output (zod) ─▶ validate ─▶ store + provenance
```

- **Scope:** `{ refs?: string[]; changesSince?: string; query?: string }`.
  "Quiz me on this week's work" and "flashcards for chapter 6" both reduce to it.
- **Quiz:** questions with choices, answer, explanation and citations;
  attempts are stored.
- **Flashcards:** front, back and citations. Review is a simple flip-through;
  spaced repetition comes later.
- **Provenance:** every artifact records the `(source, path, version)` of each
  file it used. Stale detection and regeneration UI come later, but the data is
  recorded from day one.
- Generation runs inside the request and streams progress; no job queue in v1.

## Data model

Plain SQL with numbered migrations in `store/migrations/`. Built-in
`node:sqlite`, so there are no native dependencies (see ADR-0002).

```text
sources     id, kind, root_path, config_json, last_indexed_at
chunks      id, source_id, path, start_line, end_line, version, role, text
chunks_fts  FTS5(text, path) over chunks, tokenize = trigram
threads     id, title, created_at, last_seen_sha
messages    id, thread_id, role, content, tool_calls_json, created_at
artifacts   id, kind, title, scope_json, payload_json, model, created_at
provenance  artifact_id, source_id, path, version
attempts    id, artifact_id, answers_json, score, created_at
```

## Web (milestone 2)

React + Vite, built and served by the server. Four views: **Sources**, **Chat**,
**Library** (artifacts) and **Review** (take a quiz, flip cards). Citations open
the cited lines in a source viewer.

A `packages/shared` workspace for zod schemas and API types is created when the
web app first needs them.

## Configuration

Environment variables, read once in `config.ts`: `CORVUS_DATA_DIR`
(default `./data`), `CORVUS_PORT`, `GOOGLE_GENERATIVE_AI_API_KEY`,
`CORVUS_CHAT_MODEL`, `CORVUS_GEN_MODEL`. Sources are registered through the
CLI or API and stored in SQLite.
