# AGENTS.md

Repo conventions and technical invariants for coding agents and contributors.

## Core invariants

- **Writes to sources go through `sources/`.** File edits go through
  `apps/server/src/sources/edits.ts` (the agent's `edit_file` / `write_file`,
  via a writable source's `writeFile`, recorded in `source_edits` so they can
  be undone), and allowlisted local git commands go through
  `apps/server/src/sources/git.ts` + `git-commands.ts` (write git commands
  require an editable git source; remote/network commands and destructive flags
  are blocked). Corvus's own copies under the data directory are written only
  by `apps/server/src/sources/uploads.ts` (uploaded files) and
  `apps/server/src/sources/books.ts` (extracted books, and PDF ingest jobs and
  website transcriptions under `<data dir>/ingest/`).
- **Use refs outside `sources/`.** Outside `apps/server/src/sources/`, address
  content by ref (`source:path#Lx-y` or `source:path#b<id>`), never by absolute
  filesystem path.
- **No shell strings for subprocesses.** Run `git` and the Python extractor via
  `execFile` with argument arrays.
- **Python stays in `tools/pdf-extract/`.** It is an isolated `uv` project; the
  server invokes it as a CLI and parses its JSON output.
- **Strict, erasable TypeScript.** No `any` and no unsafe casts. Node executes
  `.ts` files directly, so stick to erasable syntax (no `enum`, no parameter
  properties) and include `.ts` extensions on relative imports.
- **Keep dependencies scoped.** Add a package to the narrowest workspace that
  needs it.

## Web conventions (`apps/web`)

- Styling and primitives: Tailwind CSS v4, shadcn/ui (`base-nova` on
  `@base-ui/react`) in `src/components/ui/`, and AI Elements in
  `src/components/ai-elements/`. Use Base UI's `render` prop for composition
  (never Radix `asChild`).
- Co-locate feature CSS with its component, placing breakpoint,
  `(pointer: coarse)`, and `(hover: hover)` rules right after each element's
  base rule.
- Access and mutate server data through `api/` TanStack Query hooks; keep
  cross-component UI state in `state/` Zustand stores.
- Extract non-trivial component logic into `*.logic.ts` modules with co-located
  unit tests.

## Planning and GitHub workflow

Planned work, bugs, milestones, and follow-up ideas live on GitHub rather than
in Markdown files. Use the `gh` CLI when coordinating work:

- **Issues (`gh issue`):** file bugs, tasks, or follow-up ideas spotted during
  implementation so unrelated work stays out of the current diff.
- **Milestones & Projects:** group multi-step features under a GitHub Milestone
  (and Project board when active) and reference issue numbers (`Closes #123` or
  `Refs #123`) in PRs and commits.
- **Pull requests (`gh pr`):** keep PRs focused and link the issue(s) they
  address.
- **Docs:** read `docs/design.md` or `docs/ui/` as needed for context, and
  update them when architecture, data models, or UI behavior change.

## Verification

```sh
pnpm check                              # Biome, typecheck, and all workspace tests (must pass before committing)
pnpm dev                                # Local API (:4321) + Vite (:5173)
cd tools/pdf-extract && uv run pytest   # PDF extractor tests (no model download)
```

CI runs `pnpm check` under `xvfb-run` (Chromium + Firefox WebGL) on PRs and
pushes to `main`, and runs `pytest` when `tools/pdf-extract/` or
`apps/server/src/books.ts` changes.

## Commits and branches

- Small Conventional Commits (`feat(reader): ...`, `fix(ingest): ...`,
  `docs: ...`).
- No AI attribution lines or `Co-Authored-By` trailers in commits.
- Delete branches (locally and on remote) once merged or fast-forwarded into
  `main`.
