# ADR-0010: Notebooks

**Status:** Accepted

**Date:** 2026-11-29

## Context

Corvus has one implicit workspace: every source, chat and quiz is global, and
the app opens straight into a chat. The author wants to study more than one
subject, each with its own material, and to start from a home page that lists
them.

## Decision

- A **notebook** is a named workspace. Each one has its own sources, chats and
  library (quizzes and decks). The UI and the API both call it a notebook.
- **A source belongs to exactly one notebook** (`sources.notebook_id`).
  Threads and artifacts get a `notebook_id` too. Deleting a notebook deletes
  everything in it, including Corvus's own copies of its uploaded files and
  guides. The learner's repos and folders are never touched.
- **Ids stay global.** Source ids stay unique across notebooks, so a ref
  (`source:path#Lx-y`) still names one file without saying which notebook it
  belongs to, and stored citations and provenance stay valid. Adding a source
  whose id another notebook already uses fails, and the error names that
  notebook.
- **Migration:** existing data moves into a notebook with id `default` named
  "My notebook", which the learner can rename. A fresh database starts with the
  same empty notebook.
- **Agent scope:** a chat's tools, digest and search see only its notebook's
  sources. Reading a ref from another notebook fails as an unknown source.
  `corvus mcp` takes the notebook from `CORVUS_NOTEBOOK_ID`, which the chat
  turn sets, or from `--notebook`.
- **API:** notebook-wide lists and creates are nested under
  `/api/notebooks/:notebookId/` (status, sources, upload, threads, artifacts,
  search). Calls that name one item by its global id (a thread, an artifact, a
  file ref, deleting or re-indexing a source) stay where they are.
- **CLI:** commands that list, create or search take `--notebook <id>`. Without
  it, `CORVUS_NOTEBOOK` is used, then the only notebook if there is just one;
  otherwise the command fails and lists the notebooks. `corvus notebook
  list|add|rename|remove` manages them.
- **Web:** `#/` is the **home page**, a list of notebooks with a way to create
  one. Opening Corvus always lands there. A notebook's views move under
  `#/n/:notebookId/` (`chat`, `review`, `sources`, `read`). Links from before
  this change (`#/chat/:id` and the rest) redirect into the `default`
  notebook.

## Consequences

- Each subject gets its own digest, search results and library; nothing leaks
  between them.
- Every data-access path takes a notebook id, which touches the store, tools,
  digest, HTTP API, CLI and web app at once.
- One repo can't be shared by two notebooks. Allowing that later would need a
  many-to-many link between notebooks and sources and a new ADR.
- Opening the app takes one extra tap to reach a notebook.
