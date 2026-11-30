# Milestone 8 working plan: notebooks

Delete this file when the milestone is done ([AGENTS.md](../../AGENTS.md)).
Decision: [ADR-0010](../adrs/0010-notebooks.md).

## Server

- Migration `0010-notebooks.sql`: `notebooks (id, name, created_at)`, the
  `default` row ("My notebook"), and `notebook_id` on `sources`, `threads` and
  `artifacts`, with every existing row in `default`.
- `notebooks.ts`: list, get, create (slug id from the name), rename, delete.
  Delete removes the notebook's sources through `deleteSource`, so uploads and
  guides lose their copies.
- `registry.ts`: `addSource` takes a `notebookId`; `listSources(db, notebookId)`.
- Threads and artifacts carry `notebookId`; their lists filter by it.
- `search()` limits hits to the notebook's sources.
- `ToolContext` carries a `notebookId`; `loadSource` refuses other notebooks'
  sources. The digest lists the notebook's sources only.
- The chat turn sets `CORVUS_NOTEBOOK_ID` for `corvus mcp`.
- HTTP: `/api/notebooks` (GET, POST), `/api/notebooks/:id` (PATCH, DELETE),
  and the nested status, sources, upload, threads, artifacts and search.

## CLI

- `--notebook` / `CORVUS_NOTEBOOK` / single-notebook fallback.
- `corvus notebook list|add|rename|remove`.

## Web

- Routes: `/` Home, `/n/$notebookId` layout (Shell) with the four views;
  legacy paths redirect to `/n/default/...`.
- Query keys and hooks take the notebook id.
- Home page: notebook list (name, sources, chats, last activity), New
  notebook, rename and delete.
- Top bar or rail: the notebook's name, and a way back home.
- `docs/ui/home.md`, `docs/ui.md`, `docs/design.md`.
