# ADR-0002: Lexical search and agent tools before embeddings

**Status:** Accepted

**Date:** 2026-11-27

## Context

Most notebook tools retrieve with vector search. Study repos are mostly code,
identifiers and structured Markdown, where exact terms (`st_ino`, `utmp`,
`lseek`) matter more than semantic closeness, and an agent can explore with
search, read and list the way a coding harness does. Embeddings add a model
dependency, re-embedding costs and another index to keep fresh.

## Decision

v1 retrieves with SQLite FTS5 using the `trigram` tokenizer, ranked by `bm25`,
plus agent tools (`search`, `read`, `list`, `recent_changes`). The database is
the built-in `node:sqlite` module; on Node 24.22 (SQLite 3.54.1) FTS5 with
`trigram` works, so there is no native dependency. Embeddings are deferred
until the eval set shows lexical search missing things it should find.

## Consequences

- Indexing is fast, deterministic and free; re-indexing a file costs nothing.
- Purely conceptual queries with no shared words may miss; the agent can
  rephrase or browse, and the evals will show how often this happens.
- Trigram search needs queries of at least three characters.
- `sqlite-vec` can be added later in the same database file.
