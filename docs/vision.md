# Vision

## The idea

NotebookLM-style tools treat sources as frozen uploads. A learner's real study
material isn't frozen: it lives in a git repository that changes every session,
with code, notes, workbenches and progress logs.

Corvus treats that repository as a **live source**. It reads the working tree
directly, so it sees uncommitted work, and it uses git to know what changed and
when. On top of that it offers:

- an **agent you can chat with** that can search and read your repo and knows
  what you worked on recently, so you don't need a coding harness just to talk
  about your studying. It runs on an agent CLI you already have (such as Claude
  Code) or on an API key;
- **quizzes and flashcards** generated from exactly the material you choose,
  each with citations back to the source lines and file versions it used.

The first user is the author, studying systems programming in C from a git repo
on a VM. Corvus runs on the same machine as the repo.

## Principles

1. **The repo is the source of truth; Corvus only reads it.** Corvus never
   writes to a source. Generated content lives in Corvus's own data directory.
2. **Grounded, with exact citations.** Answers and artifacts cite
   `source:path#Lstart-end`. Never invent a citation; say when something isn't
   in the sources.
3. **Fresh by default.** The agent reads files live from disk and starts every
   chat knowing what changed since the last one.
4. **Prove before expanding.** A feature enters v1 only if it helps prove the
   core loop below. Everything else goes to the [parking lot](parking-lot.md).
5. **Boring infrastructure.** One process, SQLite, plain modules. Add a layer
   only when its absence hurts.

## v1 scope

The core loop v1 must prove:

> Point Corvus at a local git repo. Ask it about your current work and get
> correct, cited answers that reflect what you just did. Generate a quiz or
> flashcard deck on a chosen scope.

In scope:

- **Sources:** a local git repository (working tree + git history) and
  standalone Markdown files.
- **Agent chat** with read-only tools, a workspace digest, and stored threads.
- **Generation:** quizzes and flashcards, with provenance recorded.

## Non-goals for v1

- PDFs, URLs, audio or video sources. (PDF ingestion is a known quantity;
  it isn't what v1 needs to prove.)
- Podcasts and TTS (planned for after v1).
- Accounts or multiple users. Access is over an SSH tunnel or Tailscale.
- Writing to sources, or making code edits. (Corvus does keep its own copies
  of uploaded files and its guides under its data directory; ADR-0006 and
  ADR-0008. The learner's sources stay read-only.)
- Cloning, pulling or webhooks for remote repos.
- Embeddings or vector search. Lexical search plus tools comes first.
- Background jobs, or generating content automatically on commit.
- Providers beyond Claude Code. (Codex, Gemini and Grok harnesses were added
  after v1; an API route is still parked.)
- A mobile app, mind maps, slides, or graphs.

## Measures of success

- Most questions in [`evals/`](../evals/) cite the right files.
- A fresh chat mentions recent work without being asked.
- After a week of real study, the author reaches for Corvus instead of a coding
  harness when they want to talk through their work.
