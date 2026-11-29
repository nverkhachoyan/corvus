# Plan: sources in the rail, threads in a switcher

> **Done** (Milestone 5, 2026-11-28). Kept for history; the decision lives in
> [ADR-0005](../adrs/0005-sources-rail-thread-switcher.md) and the current
> layout in [ui.md](../ui.md#layout). Files no longer open in the right panel
> ([ADR-0007](../adrs/0007-files-open-in-the-rail.md)).

Working plan for the layout change the author approved on 2026-11-28.

## Why

The repo is Corvus's subject, but on screen it was a status line in the rail
footer and a separate Sources page, while a thread list held the most visible
column. Threads are switched rarely. The left column now shows what Corvus
reads (the sources and their files), and threads move behind the chat title.

## Fixed decisions

- **Rail:** the wordmark, then **Sources**: one tree per source, then
  **Chats** (see the follow-up below), then the footer (theme switch,
  shortcuts).
- **Source rows say what kind they are.** Each kind has its own icon and its
  own secondary line:
  - git repo: a branch icon, `id`, then `main 40a0210 ±3`. Files and folders
    with uncommitted changes are marked (`M`, `A`, `D`, `?` letters in the
    warning colour on files, a dot on folders that contain changes).
  - folder: a folder icon, `id`, then the file count. No change marks.
  - later kinds (a single Markdown file, PDF) follow the same rule: their own
    icon and their own secondary line. A single-file source has no expand
    arrow and opens on click. Not built here: the server has no such kind.
  - the row's bead is the watcher state, as in the old footer line.
- **Tree:** folders expand in place and load lazily through `useDirectory`
  (`/api/list`). A file opens in the panel's File tab (`openRef`); the file
  shown there is highlighted in the tree. On the Sources page, which has no
  panel, a file opens in the file browser dialog. Expanded folders are kept per
  browser. Rows are 28px, 44px under `(pointer: coarse)`.
- **Source header actions:** a "Sources" section label and a Manage sources
  button that opens the Sources page, which stays for adding, re-indexing and
  removing. With no sources the section is one "Add a source" line.
- **Server:** `SourceDto.git` gains `changes: { path, status }[]` (uncommitted
  paths from `changesSince`, capped at 500), so the tree can mark them. The
  10-second status poll keeps it fresh.
- **Threads:** the chat title in the top bar is a switcher button (title and a
  chevron). It opens a popover with New chat, the filter and the same
  day-grouped list with rename and delete; below 820px it is a bottom sheet.
  On Review and Sources the bar shows a Chats button that opens the same list.
  New chat moves to the top bar and is always shown. The trigger carries a
  pulsing dot when a chat other than the open one is answering. `⌘K` still
  finds any thread. The `⋯` menu for the open chat stays.
- **Not doing now:** bots (parking lot), revealing the open file in the tree,
  a filter over the tree, single-file source kinds.

## Agenda

- [x] Docs: this plan, ADR-0005, Milestone 5 in the roadmap, parking lot
- [x] Server: uncommitted paths on `SourceDto.git`, with tests
- [x] Web: source tree in the rail (`features/sources/SourceTree.tsx`,
      `sourceTree.logic.ts` with unit tests); git status lines leave the footer
- [x] Web: thread switcher in the top bar; thread list leaves the rail
- [x] Browser tests for the tree and the switcher; existing shell tests updated
- [x] `docs/ui.md` and `docs/design.md` updated; done test checked

## Follow-up: rail sections (approved 2026-11-28)

- [x] Sources and Chats as collapsible rail sections: independent with a
      draggable split above 820px, one at a time in the phone drawer; open
      state and split remembered; closed headings keep `±N` and the
      answering dot. The title switcher stays.

## Done test

At 1440, 1000 and 390px, in light and dark:

1. The rail shows each source with its kind's icon and secondary line; a git
   source shows branch, short HEAD and `±N`.
2. Expanding folders in the study repo works; editing a file in the repo marks
   it (and its folders) within about 10 seconds, and committing clears it.
3. Clicking a file opens it in the File tab (full screen on a phone, with the
   rail drawer closed) and the row is highlighted.
4. The chat title opens the switcher; picking a thread, renaming, deleting and
   New chat work; on a phone it is a bottom sheet reachable with a thumb.
5. A chat answering in the background shows a dot on the switcher.
6. Both rail sections open on a laptop with a working split; on a phone only
   one opens at a time.
7. `pnpm check` passes.
