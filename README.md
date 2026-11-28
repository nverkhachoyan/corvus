# Corvus

Corvus is a personal study notebook that reads a **local git repository** as a
live source. You keep studying in your own repo (editor, terminal, commits);
Corvus indexes it, notices what changed, and gives you an agent to chat with
about your work and to generate quizzes and flashcards from it.

**Status:** v1 in progress. See [the roadmap](docs/roadmap.md) for the current
milestone and agenda.

## Docs

- [Vision](docs/vision.md): what Corvus is, v1 scope, and non-goals.
- [Design](docs/design.md): architecture, modules, and data model.
- [Roadmap](docs/roadmap.md): milestones, done tests, and the current agenda.
- [Parking lot](docs/parking-lot.md): good ideas that are not v1.
- [ADRs](docs/adrs/): decisions that should not be re-argued casually.
- [Evals](evals/): real questions that define "works well".

## Layout

```text
apps/server   Node process: sources, index, agent, generators, HTTP
docs/         vision, design, roadmap, ADRs
evals/        question sets used to judge retrieval and answers
data/         runtime state (gitignored): corvus.db, uploads
```

The web app (`apps/web`) arrives in milestone 2.

## Commands

Requires Node 24+ and pnpm.

```sh
pnpm install
pnpm check      # Biome + TypeScript (+ tests once they exist)
pnpm dev        # run the server with --watch
```

Contributors and coding agents: read [AGENTS.md](AGENTS.md).
