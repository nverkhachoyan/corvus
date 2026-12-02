# Corvus

Corvus is a personal study notebook that reads a **local git repository** as a
live source. You keep studying in your own repo (editor, terminal, commits);
Corvus indexes it, notices what changed, and gives you an agent to chat with
about your work and to generate quizzes and flashcards from it.

**Status:** v1 is complete; work since then is tracked as milestones in
[the roadmap](docs/roadmap.md) (milestone 10, books and asides, is open). The
[parking lot](docs/parking-lot.md) holds what might come next.

## Docs

- [Vision](docs/vision.md): what Corvus is, v1 scope, and non-goals.
- [Design](docs/design.md): architecture, modules, and data model.
- [Roadmap](docs/roadmap.md): milestones, done tests, and the current agenda.
- [Parking lot](docs/parking-lot.md): ideas nobody has asked to build yet.
- [UI](docs/ui.md): web UI direction, tokens, layout and conventions, with
  one spec per view in [docs/ui/](docs/ui/).
- [ADRs](docs/adrs/): decisions that should not be re-argued casually.
- Plans: a large milestone's working plan sits in `docs/plans/` while it is
  open and is deleted once done; the ADRs and the roadmap keep the history.
- [Research](docs/research/): dated notes on how other projects solve a
  problem, behind some ADRs.
- [Evals](evals/): real questions that define "works well".

## Layout

```text
apps/server      Node process: sources, index, agent, generators, HTTP
apps/web        React + Vite web UI
packages/shared API contract shared by server and web
docs/           vision, design, UI, roadmap, ADRs, research
evals/          question sets used to judge retrieval and answers
data/           runtime state (gitignored): corvus.db, uploads, books
```

## Commands

Requires Node 24+ and pnpm.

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
