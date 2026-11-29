# ADR-0007: Files open in the rail, beside the sources

**Status:** Accepted

**Date:** 2026-11-29

## Context

[ADR-0005](0005-sources-rail-thread-switcher.md) put the sources in the left
rail as file trees, but a file picked in that tree still opened in the right
panel's File tab, on the other side of the screen from the row that opened it.
The right panel was doing two jobs: the Library (what Corvus made) and the
cited lines of an open file (what Corvus reads). The NotebookLM layout Corvus
started from keeps a source's text with the sources on the left and leaves the
right for generated output.

## Decision

- A file opens in the left rail, in place of the tree: a bar with **Sources**
  (back to the tree) and Expand, then the same file viewer as before. Source
  tree rows, cited ref chips, quiz citations, search results and the file
  browser's "Show in sidebar" all open it there.
- While it shows a file the rail takes its own wider width (520px by default,
  resizable and remembered), always leaving the main view 360px and a docked
  Library its minimum. Back returns the rail to the tree at its own width.
- A docked rail hidden by the learner still opens to show a cited file;
  closing the file hides it again. Hiding the rail closes the file.
- On a phone the file fills the rail drawer, and Back shows the tree in the
  same drawer. Closing the drawer, or any change of view, closes the file, so
  the drawer always opens on the tree.
- On a laptop the file stays open across changes of chat or view, like the
  sources around it. Esc closes it.
- The right panel holds only the Library. It has no tabs.

This supersedes ADR-0005's "the right panel (Library and File)"; the rest of
ADR-0005 is unchanged.

## Consequences

- What Corvus reads sits on the left, what you are doing in the centre and what
  it made on the right, as in NotebookLM.
- While a file is open the tree and the chats are out of sight; the top bar's
  chat switcher still changes chat.
- On a laptop of 1100px to about 1300px with the Library docked, the main view
  shrinks towards its 360px minimum while a file is open.
- The Sources page can show files in the rail too, so it no longer needs the
  file browser for them.
