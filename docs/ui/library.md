# Library

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

The Library lives in the right panel under a `Library <count>` heading (the
count includes saved explorers).

## Creation buttons

A top row with **+ Quiz** and **+ Flashcards**, each opening the
[Generate dialog](generate.md). There is no kind filter; icons and kind colors
distinguish quizzes, flashcard decks, and explorers.

## List

Quizzes and flashcard decks appear newest-first in one ungrouped list, followed
by an **Explorers** section (newest-first, excluding failed or replaced
explorers).

- **Quiz / deck row:** kind icon, title (up to 2 lines), item count, latest
  result (`6/8`, `not taken`, or `knew 7/15`), age, and `· sources changed` in
  warning color when any cited file changed on disk. Hovering shows the scope.
  Clicking opens [Review](review.md) and highlights the active row. Hover/focus
  reveals Delete with confirmation (on touch screens, Delete lives inside
  Review's Details).
- **Explorer row:** sliders icon, title, pin summary (`pinned under
  01-disks.md`, `pinned in 2 places`, or `not pinned`), and age. Clicking opens
  a dialog displaying the running explorer with **Pin to book** (when citing a
  book), links to pinned passages with **Unpin**, **Open the chat**, and
  **Delete**.
