# AGENTS.md

Instructions for coding agents and contributors. They apply to the whole repo.

## Before working

- Read `docs/vision.md`, `docs/design.md`, and the open milestones in
  `docs/roadmap.md`.
- Build what the user asks for. If a milestone is open, its plan lives in its
  own folder under `docs/` (for example `docs/m15-unified-explorers-and-asides/plan.md`).
  Ideas that come up along the way and nobody asked for go to
  `docs/parking-lot.md` instead of being built.
- Keep docs tight: Markdown files document either the **current shape** of
  Corvus (`docs/vision.md`, `docs/design.md`, `docs/ui.md`, `docs/ui/*.md`) or
  **planned future work** (`docs/roadmap.md`, active milestone folders,
  `docs/parking-lot.md`). Delete a milestone's plan folder once it is done and
  fold any architectural changes into `docs/design.md` and `docs/ui.md`.

## Rules

- Sources are read-only. No code path may write inside a source root. The two
  exceptions are `apps/server/src/sources/uploads.ts` and
  `apps/server/src/sources/books.ts`, which create and remove Corvus's own
  copies of uploaded files and books under the data dir. `sources/books.ts` is
  also the only writer of PDF ingest jobs under `<data dir>/ingest/`.
- Outside `apps/server/src/sources/`, address content by ref
  (`source:path#Lx-y` or `source:path#b<id>`), never by absolute path.
- Run git with `execFile` and argument arrays, never a shell string.
- No new workspace package, framework or dependency without a reason the
  current milestone needs. Add a dependency to the narrowest workspace.
- Python only in `tools/pdf-extract/` (the PDF extractor, a uv project). The
  server runs it with `execFile` and reads its JSON; nothing imports it.
- Strict TypeScript: no `any`, no unsafe casts. Node runs `.ts` directly, so
  use erasable syntax only (no enums or parameter properties) and import with
  `.ts` extensions.

## Web (`apps/web`)

- Use Tailwind CSS v4 and shadcn/ui (`base-nova` on `@base-ui/react`)
  components from `src/components/ui/` and AI Elements from
  `src/components/ai-elements/`. Prefer Base UI's `render` prop composition
  (never Radix `asChild`).
- Put any feature-specific CSS beside its component, with breakpoint,
  `(pointer: coarse)` and `(hover: hover)` rules right after each element's
  base rule.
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

CI (`.github/workflows/`) runs `pnpm check` on every pull request and push to
`main`, under `xvfb-run` with Playwright's Chromium and Firefox (the explorer
suites need WebGL, which headless Firefox gets only with a display).
`pdf-extract.yml` runs the extractor's tests only when `tools/pdf-extract/`
or `apps/server/src/books.ts` changes (its donetest tests call the server's
chapter splitter with node); they need no model download.

## Commits

- Small Conventional Commits (`feat(index): ...`, `docs: ...`).
- Tick roadmap agenda items in the same commit that finishes them.
- No AI attribution lines in commit messages.
- Once a branch is fast-forwarded or merged into `main`, delete it (locally and
  on the remote, if pushed) unless it is still needed for something else.
