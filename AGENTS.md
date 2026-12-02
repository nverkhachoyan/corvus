# AGENTS.md

Instructions for coding agents and contributors. They apply to the whole repo.

## Before working

- Read `docs/vision.md` (scope and non-goals), `docs/design.md`, and the
  current milestone in `docs/roadmap.md`.
- Build what the user asks for. If a milestone is open, its agenda is the
  default work. Ideas that come up along the way and nobody asked for go to
  `docs/parking-lot.md` instead of being built.
- Changing a decision in `docs/adrs/` requires a new ADR. Check `docs/adrs/`
  for decisions a change touches. If a request conflicts with one, say so
  before building; if it goes ahead, write the new ADR in the same commit and
  mark the old one's status as superseded in part or in full.
- A large milestone's working plan may live in `docs/plans/` while it is open.
  Delete it once the milestone is done; its ADR and the roadmap are the
  history.

## Rules

- Sources are read-only. No code path may write inside a source root. The two
  exceptions are `apps/server/src/sources/uploads.ts` and
  `apps/server/src/sources/books.ts`, which create and remove Corvus's own
  copies of uploaded files and its books under the data dir (ADR-0006,
  ADR-0013). `sources/books.ts` is also the only writer of PDF ingest jobs
  under `<data dir>/ingest/` (ADR-0016).
- Outside `apps/server/src/sources/`, address content by ref
  (`source:path#Lx-y`), never by absolute path.
- Run git with `execFile` and argument arrays, never a shell string.
- No new workspace package, framework or dependency without a reason the
  current milestone needs. Add a dependency to the narrowest workspace.
- Python only in `tools/pdf-extract/` (the PDF extractor, a uv project). The
  server runs it with `execFile` and reads its JSON; nothing imports it.
- Strict TypeScript: no `any`, no unsafe casts. Node runs `.ts` directly, so
  use erasable syntax only (no enums or parameter properties) and import with
  `.ts` extensions.

## Web (`apps/web`)

- Put CSS beside its component, with breakpoint, `(pointer: coarse)` and
  `(hover: hover)` rules right after each element's base rule.
- Read and mutate server data only through `api/` query hooks.
- Keep cross-component UI state in `state/` stores.
- Extract non-trivial component logic into `*.logic.ts` with unit tests beside
  it.

## Commands

```sh
pnpm check      # must pass before a commit
pnpm dev
cd tools/pdf-extract && uv run pytest   # the extractor's tests
```

## Commits

- Small Conventional Commits (`feat(index): ...`, `docs: ...`).
- Tick roadmap agenda items in the same commit that finishes them.
- No AI attribution lines in commit messages.
- Once a branch is fast-forwarded or merged into `main`, delete it (locally and
  on the remote, if pushed) unless it is still needed for something else.
