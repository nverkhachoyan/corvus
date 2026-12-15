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
  by `apps/server/src/sources/uploads.ts` (uploaded files),
  `apps/server/src/sources/books.ts` (extracted books, and PDF ingest jobs and
  website transcriptions under `<data dir>/ingest/`) and
  `apps/server/src/sources/remote.ts` (clones of public https repositories,
  which the server pulls; the agent's `git` tool stays local-only).
- **Use refs outside `sources/`.** Outside `apps/server/src/sources/`, address
  content by ref (`source:path#Lx-y` or `source:path#b<id>`), never by absolute
  filesystem path.
- **Migrations are append-only.** Never edit or remove a file in
  `apps/server/src/store/migrations/`; add the next numbered file and its line
  (`sha256sum` format) to `apps/server/src/store/migrations.sha256`. Index every
  new foreign key (`store/indexes.test.ts` checks). That test also runs every
  route and every agent tool against a seeded notebook
  (`store/studied-notebook.fixtures.ts`: `routePaths`, `writePaths`, `deletePaths`,
  `toolArgs`, `writeToolArgs`) and fails on a full scan of a growing table or an
  aggregate over a join of two (use a correlated subquery per parent row), so a
  new route or tool needs a line there, and a new table that grows with use joins
  its `GROWING` list.
- **No shell strings for subprocesses.** Run `git` and the Python extractor via
  `execFile` with argument arrays.
- **Python stays in `tools/pdf-extract/`.** It is an isolated `uv` project; the
  server invokes it as a CLI and parses its JSON output.
- **Strict, erasable TypeScript.** No `any` and no unsafe casts. Node executes
  `.ts` files directly, so stick to erasable syntax (no `enum`, no parameter
  properties) and include `.ts` extensions on relative imports.
- **No floating promises.** Biome's `noFloatingPromises` and `noMisusedPromises` are on: await
  or return a promise, or mark a deliberate fire-and-forget with `void`. `void` silences the lint,
  not a rejection: it ends `corvus mcp` and short CLI commands, and `corvus serve` only logs it
  as a bug, so detached background work catches and logs its own errors.
- **Keep dependencies scoped.** Add a package to the narrowest workspace that
  needs it. Versions several workspaces share live in `pnpm-workspace.yaml`'s
  `catalog` and are referenced as `catalog:`.

## Code & workspace conventions

- **Minimal comments.** Default to no comment; prefer clearer names and smaller
  functions. Keep a comment only when the code cannot be understood without it:
  a non-obvious invariant, a security or correctness constraint, an external
  workaround, a `biome-ignore` with a brief reason, or the _why_ behind
  something surprising — condensed to 1–2 lines. Delete comments that restate
  code, narrate steps, label sections, tag milestones, document obvious
  parameters, or add verbose internal JSDoc.
- **Zero-build workspace packages.** Internal packages under `packages/` expose
  domain subpath `exports` pointing directly to `./src/*.ts` (no build step and
  no `{ types, import }` wrappers).
- **No re-export barrels.** Import directly from defining modules or domain
  subpaths; do not keep compatibility shims or re-export-only `index.ts` files.
- **Tests hold in every time zone.** A test that asserts a calendar day or clock time pins
  its zone with `withTimeZone` from `@corvus/testing/time` (synchronous callbacks only) instead
  of relying on the machine's.
- **Tests hold under load and in any order.** A test doesn't depend on rendered sizes, on running
  before another test, or on other processes' files in the shared temp dir; a deliberately
  exhaustive test sets its own timeout.
- **Per-package `typecheck` and `vitest`.** Every workspace package defines
  `"typecheck": "tsc -p . --noEmit"` so root `pnpm -r typecheck` covers it
  automatically, and packages with tests declare `vitest` in their own
  `devDependencies`.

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
- Tests talk to the fake server in `src/test/fakeApi.ts`. A request it doesn't
  handle, or that no real server route matches, fails the test. So does a
  `console.error` or `console.warn` during a browser test (React warnings
  included); a test that expects one mocks that console method itself. The route list
  (`@corvus/shared/api-routes`) is generated: after adding, renaming or removing
  a server route, run
  `pnpm --filter @corvus/server exec vitest run src/http/routes.test.ts -u`.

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
pnpm knip                               # Unused files, exports and dependencies (not in pnpm check)
pnpm dev                                # Local API (:4321) + Vite (:5173)
cd tools/pdf-extract && uv run pytest   # PDF extractor tests (no model download)
pnpm audit                              # Published advisories against the npm lockfile
pnpm build && pnpm --filter @corvus/web e2e  # Built app against a real server (needs a Playwright browser)
```

`pnpm build` fails when the first page load (the entry, its preloaded chunks and
stylesheets, brotli-compressed), or what any route loads on top of it (its chunk, its parent
layouts' chunks and their static imports), outgrows its budget in
`apps/web/scripts/check-bundle-budget.ts` (the notebook layout, which every notebook page loads,
has a tighter one); load heavy libraries and panels that open on request on demand (a dynamic
`import()` or `React.lazy`, as pdf.js, the side panel's tabs and the file panel are) rather than
raising it. `BUNDLE_REPORT=1 pnpm build` (or part of a route, like `BUNDLE_REPORT=read`) lists
each file a load fetches, biggest first. On PRs and
pushes to `main`, CI's `check` job lints the workflow files (actionlint, with shellcheck on `run:`
scripts; pinned and checksummed in `ci.yml`), then runs `pnpm build`, Biome, typecheck, every test
except the web browser projects, and `pnpm knip`; parallel `browser` jobs run those projects under
`xvfb-run` (Chromium in two `--shard`s, every other `browser*` project with Firefox), so name
a browser project `browser-<engine>`. The Chromium 1/2 and Firefox jobs also run `apps/web/scripts/e2e-smoke.ts`,
which seeds a notebook, a folder source and a book in a fresh data dir with the CLI, starts the real
`corvus serve` on the build, and opens the home page, the Library, the Reader, the sources page and
a search, then asks a question in the chat, asks for an edit to the note and for a new note,
undoing both from the chat, and stops an answer mid-turn. A fake `claude` CLI first on `PATH`
(`apps/web/scripts/e2e-fake-claude.ts`) answers them: it calls the real `search`, `edit_file` or
`write_file` tool through the `corvus mcp` its `--mcp-config` names and streams Claude Code's
stream-json (or streams half an answer and hangs until stopped, noting its pid so the test can
check the server killed it), so the provider spawn, MCP, SSE, cancel, the stored answer and the
recorded, undoable edits run for real with no model. It fails on a page error, a console error or warning, or a failed request to the server,
and the job uploads a screenshot and the server log. Add a step there when a change could break
the app against the real server in a way the fake API hides. The browser jobs run with `TZ=Pacific/Kiritimati`
(UTC+14), and `zones` jobs rerun every node test suite under `Pacific/Kiritimati` and
`Pacific/Pago_Pago` (UTC-11). `flake-hunt.yml` reruns all of `ci.yml` weekly (and on demand) in
four orders shuffled with `--sequence.shuffle`; each job name starts with its seed, and
`pnpm exec vitest run --sequence.shuffle --sequence.seed=<seed>` (with the job's `--project` and
`--shard`) replays that order. `report-failures.yml` opens or updates an issue when a scheduled or
hand-started hunt or audit fails on `main`. CI also runs `pytest` when
`tools/pdf-extract/` or `apps/server/src/books/split.ts` changes. With a build in
`apps/web/dist`, the server tests also check that `corvus serve` serves it.

`audit.yml` checks the locked dependencies for published advisories (`pnpm audit --audit-level
moderate`, `pnpm audit signatures`, and `pip-audit` on the extractor's `uv export --locked`) when a
lockfile or manifest changes, weekly on `main`, and before every release. Fix an advisory by
updating the dependency; to accept one on purpose, add its GHSA id to `auditConfig.ignoreGhsas` in
`pnpm-workspace.yaml` (or `--ignore-vuln <id>` in the workflow's `pip-audit` step) with a comment
saying why.

## Commits and branches

- Small Conventional Commits (`feat(reader): ...`, `fix(ingest): ...`,
  `docs: ...`).
- No AI attribution lines or `Co-Authored-By` trailers in commits.
- Delete branches (locally and on remote) once merged or fast-forwarded into
  `main`.
- Cut releases from a clean `main` with `pnpm release <version>` (use `--dry-run`
  to preview). Pushing the `v*.*.*` tag triggers `.github/workflows/release.yml`, which runs
  `ci.yml`, `pdf-extract.yml` and `audit.yml` themselves (via `workflow_call`) before it publishes, so
  change checks there, not in a copy.
