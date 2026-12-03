# Corvus

Corvus is a local study harness — NotebookLM expanded and run on your own
machine. Each notebook holds **PDF books** (turned into clean, structured
Markdown books), **uploaded notes**, and **live local git repositories**; on
top of them Corvus gives you an interactive Reader, grounded agent chat over
local CLIs (Claude Code, Codex, Gemini, Grok), quizzes, flashcards, and
agent-built interactive explorers.

**Status:** Active development — see [the roadmap](docs/roadmap.md) for the
current milestones and [the parking lot](docs/parking-lot.md) for later ideas.

## Docs

- [Vision](docs/vision.md): what Corvus is, principles, and scope.
- [Design](docs/design.md): current architecture, modules, and data model.
- [UI](docs/ui.md): web UI direction, tokens, layout and conventions, with
  one spec per view in [docs/ui/](docs/ui/).
- [Roadmap](docs/roadmap.md): open milestones and links to their working plans
  under `docs/m<NN>-*/`.
- [Parking lot](docs/parking-lot.md): ideas nobody has asked to build yet.
- [Evals](evals/): real questions that define "works well".

## Layout

```text
apps/server        Node process: sources, index, agent, generators, HTTP
apps/web           React + Vite web UI
packages/shared    API contract shared by server and web
packages/testing   test helpers shared by the server and web tests
tools/pdf-extract  Python PDF-to-Markdown extractor (uv project)
docs/              current shape (vision, design, UI) and open milestone plans
evals/             question sets used to judge retrieval and answers
data/              runtime state (gitignored): corvus.db, uploads, books, ingest
```

## Commands

Requires Node 24+ and pnpm (plus Python 3.12 and `uv` for PDF extraction).

```sh
pnpm install
pnpm check      # Biome, TypeScript and tests
pnpm dev        # API + web UI with live reload; open http://127.0.0.1:5173
pnpm build      # build the web UI that `corvus serve` serves on :4321
```

`pnpm dev` runs two processes from the repo root: the API (`corvus serve
--no-web` on 127.0.0.1:4321), which restarts when anything under
`apps/server/src` or `packages/shared/src` changes, and the Vite dev server on
127.0.0.1:5173, which hot-reloads the UI and proxies `/api` to the API. A
restart stops any chat turn in progress. Run one side alone with
`pnpm dev:server` or `pnpm dev:web`. Over SSH, forward port 5173 in dev and
4321 otherwise. Over Tailscale, run `tailscale serve --bg 5173` (or `4321`) on
the host and open `https://<machine>.<tailnet>.ts.net/` from another device on
the tailnet; both servers stay bound to loopback.

Contributors and coding agents: read [AGENTS.md](AGENTS.md).

## License

Copyright 2026 Nver Khachoyan. Licensed under the
[Apache License 2.0](LICENSE).
