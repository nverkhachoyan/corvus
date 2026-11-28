# AGENTS.md

Instructions for coding agents and contributors. They apply to the whole repo.

## Before working

- Read `docs/vision.md` (scope and non-goals), `docs/design.md`, and the
  current milestone in `docs/roadmap.md`.
- Work on the current milestone's agenda. If an idea isn't on it, add it to
  `docs/parking-lot.md` instead of building it.
- Changing a decision in `docs/adrs/` requires a new ADR.

## Rules

- Sources are read-only. No code path may write inside a source root.
- Outside `apps/server/src/sources/`, address content by ref
  (`source:path#Lx-y`), never by absolute path.
- Run git with `execFile` and argument arrays, never a shell string.
- No new workspace package, framework or dependency without a reason the
  current milestone needs. Add a dependency to the narrowest workspace.
- Strict TypeScript: no `any`, no unsafe casts. Node runs `.ts` directly, so
  use erasable syntax only (no enums or parameter properties) and import with
  `.ts` extensions.

## Commands

```sh
pnpm check      # must pass before a commit
pnpm dev
```

## Commits

- Small Conventional Commits (`feat(index): ...`, `docs: ...`).
- Tick roadmap agenda items in the same commit that finishes them.
- No AI attribution lines in commit messages.
