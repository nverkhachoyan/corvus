# Library

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

The Library lives in the right panel as the `Library <count>` tab (the count
includes quizzes, decks, audio overviews, and saved explorers), beside the
**Study log** tab. Beside Chat those are the only two tabs; beside the Reader,
Podcasts, and Review they follow Chat (and Notes).

## Creation buttons

A top row with **+ Quiz**, **+ Flashcards**, and **+ Audio**. **+ Quiz** and
**+ Flashcards** open the [Generate dialog](generate.md); **+ Audio** opens the
[Audio overview dialog](podcast.md). There is no kind filter; icons and kind
colors distinguish quizzes, flashcard decks, audio overviews, and explorers.

## List

Audio overviews appear in an **Audio overviews** section (when present), followed
by quizzes and flashcard decks newest-first in one ungrouped list, followed by an
**Explorers** section (newest-first, excluding failed or replaced explorers).

- **Audio overview row:** headphones (or spinner while generating) icon, title,
  live stage/progress or duration and age, and `· sources changed` when cited
  files changed. Clicking opens [Podcasts](podcast.md). Hover/focus reveals
  Delete with confirmation.

- **Quiz / deck row:** kind icon, title (up to 2 lines), item count, latest
  result (`6/8`, `not taken`, or `knew 7/15`), age, and `· sources changed` in
  warning color when any cited file changed on disk. Hovering shows the scope.
  Clicking opens [Review](review.md) and highlights the active row. Hover/focus
  reveals Delete with confirmation (on touch screens, Delete lives inside
  Review's Details).
- **Explorer row:** sliders icon, title, pin summary (`pinned under
  01-disks.md`, `pinned in 2 places`, or `not pinned`), and age. Clicking opens
  a dialog displaying the running explorer with **Ask about this**, **Pin to
  book** (when citing a book), links to pinned passages with **Unpin**, **Open the chat**, and
  **Delete**.

## Study log

The **Study log** tab lists the notebook's study log entries, newest change
first. The agent writes most of them from chat (see
[chat](chat.md#study-log-chips)); the learner can add, edit, and delete them
here.

```text
┌──────────────────────────────────────┐
│ [Search the study log              ] │
│ (All 6) (Misconceptions 2) (Exercises 2)
│ (Insights 1) (Decisions 1)           │
│ (Open) (Resolved)                    │  status chips for the kind
│ [+ Add an entry]                     │
│ ┌──────────────────────────────────┐ │
│ │ ⚠ Thinks read() fills the buf…  [Open] │
│ │   ch05                            │ │
│ │   Short reads are normal on pipes.│ │
│ │   [io.c L3-5]              ✎  🗑  │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘
```

- **Filters:** a search box (every word must match the title, notes, chapter,
  exercise or refs), kind chips with counts, and status chips once a kind with
  statuses is chosen.
- **Entry:** kind icon (warning color for an open misconception), title, a
  status button, place (`ch05 ex 5.2 · sysprog`), Markdown notes, and ref chips
  that open the passage in the Reader or the file in the rail. The status
  button steps through the kind's statuses (open ↔ resolved; todo → in progress
  → done; skipped → todo), and its label says what a tap does
  (`Open: mark resolved`). Edit and Delete appear on hover or focus (always on
  touch screens); Delete asks first.
- **Editor:** inline form with kind and status choices, Title, Exercise (for
  exercises), Notes, Chapter and Refs (one per line). Edits from here skip the
  agent's ref requirement and duplicate check.
- Status changes made from chat or here refresh the list and the notebook
  home's study log row.
