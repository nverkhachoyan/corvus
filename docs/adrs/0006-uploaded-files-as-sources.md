# ADR-0006: Uploaded files become single-file sources Corvus keeps a copy of

**Status:** Accepted

**Date:** 2026-11-28

## Context

Some study material isn't in a repository: a Markdown handout, notes exported
from another app, a chapter summary written on another machine. The browser
that adds a source may not be on the server, so pointing at a path doesn't
work for a file that only exists on the learner's laptop or phone. Every source
so far is a path Corvus only reads ([ADR-0001](0001-read-the-local-working-tree.md)),
and "no code path writes inside a source root" protects the learner's own files.

## Decision

A Markdown file (`.md`, `.markdown`, `.mdx`, at most 512 KB) can be uploaded
from the web UI. The server stores a copy at `<data dir>/uploads/<id>/<name>`,
registers it as a source of kind `file` whose root is that folder, and indexes
it like any other source. Each uploaded file is its own source, with an id
taken from its file name. The copy never changes, so it has no watcher.

Only `apps/server/src/sources/uploads.ts` writes there: it creates the copy
when the source is added and deletes the folder when the source is removed,
and refuses any folder that isn't directly under `<data dir>/uploads/`. Every
other code path treats a `file` source as read-only, like any source. The
read-only rule still protects every path the learner added.

## Consequences

- Citations stay ordinary refs (`ch6-notes:ch6-notes.md#L4-9`), and search,
  the agent's tools and provenance work unchanged.
- An uploaded file is a snapshot: editing the original doesn't update it.
  Replacing it with a newer version is left for later.
- The `sources.kind` check gains `file`, which needs a table rebuild in
  SQLite; migrations now run with foreign keys off and check them before
  committing.
- PDFs or other single-file kinds can follow the same path later.
