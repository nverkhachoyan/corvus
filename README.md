# Corvus

Corvus is a local study app that runs on your own machine. Each notebook can
combine **PDF books** (converted into structured Markdown), **uploaded Markdown
notes**, and **live local git repositories or folders**. On top of those
sources, Corvus provides a Reader, grounded chat over local agent CLIs (Claude
Code, Codex, Gemini, Grok), generated quizzes and flashcards, and sandboxed
interactive explorers.

**Status:** Active development. Planned work, milestones, and backlog ideas are
tracked in [GitHub Issues](https://github.com/nverkhachoyan/corvus/issues) and
[Milestones](https://github.com/nverkhachoyan/corvus/milestones).

## Docs

- [Vision](docs/vision.md): goals, principles, and scope.
- [Design](docs/design.md): architecture, modules, and data model.
- [UI](docs/ui.md): web UI tokens, layout, and conventions, with per-view specs
  in [docs/ui/](docs/ui/).
- [Daily study routine](docs/study-routine.md): how to use Daily review,
  warm-ups, Recall and reading plans together.
- [Evals](evals/README.md): evaluation question sets for retrieval and answers.

## Layout

```text
apps/server                    Node server: sources, index, agent, artifacts, ingest, HTTP, CLI
apps/web                       React + Vite web UI
packages/shared                Shared API types and contracts
packages/client                Pure client logic: SSE, query keys, turns, explorer framing, refs, models, artifacts
packages/provider-core         Chat provider contract, process helpers, and stdio JSON-RPC
packages/provider-acp          Shared ACP permissions, update normalizer, models, and sessions
packages/provider-claude-code  Claude Code CLI harness provider
packages/provider-codex        Codex CLI app-server harness provider
packages/provider-gemini       Antigravity (Gemini) ACP harness provider
packages/provider-grok         Grok CLI ACP harness provider
packages/provider-testing      Provider test fakes, fake-CLI builders, and contract suites
packages/testing               Shared test helpers for server and web
tools/pdf-extract              Python PDF-to-Markdown extractor (uv project)
docs/                          Architecture, vision, and UI specs
evals/                         Question sets and historical evaluation logs
data/                          Runtime state (gitignored): corvus.db, uploads, books, ingest
```

## Commands

Requires Node 24+ and pnpm (plus Python 3.12 and `uv` for PDF extraction).

```sh
pnpm install
pnpm check      # Biome, TypeScript, and tests
pnpm dev        # API + web UI with live reload; open http://127.0.0.1:5173
pnpm build      # Build the web UI served by `corvus serve` on :4321
```

`pnpm dev` starts two processes from the repo root:

- The API (`corvus serve --no-web` on `127.0.0.1:4321`), which restarts on
  changes under `apps/server/src` or `packages/` (a restart interrupts any
  in-flight chat turn).
- The Vite dev server on `127.0.0.1:5173`, which hot-reloads the UI and proxies
  `/api` to the API.

Run either side alone with `pnpm dev:server` or `pnpm dev:web`.

For remote access, forward port `5173` (dev) or `4321` (built) over SSH, or use
Tailscale (`tailscale serve --bg 5173` or `4321`) and open
`https://<machine>.<tailnet>.ts.net/`. Both servers stay bound to loopback.

Contributors and coding agents: see [AGENTS.md](AGENTS.md).

## License

Copyright 2026 Nver Khachoyan. Licensed under the
[Apache License 2.0](LICENSE).
