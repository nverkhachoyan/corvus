# Library

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

The Library lives in the right panel, under a one-line `Library 2` heading.

## Make buttons

At the top, one row of plain buttons, one per kind Corvus can make: **+ Quiz**
and **+ Flashcards**. Each opens the [Generate dialog](generate.md). New kinds
get a button only when Corvus can make them (audio, slides and mind maps are
non-goals). There is no kind filter; the row icon tells them apart.

## List

Below, one list of quizzes and decks, newest first. It is not grouped by the
chat that made them; that link only shows in the Review header.

Each row shows its kind's icon, title (two lines at most), item count, last
quiz score as right out of total (`6/8`, the form used everywhere) or "not
taken" (a deck: its card count, then `knew 7/15` once studied), age, and
"· sources changed" in the warning colour when any cited source file has
changed on disk since generation; hovering shows the scope.

A row opens [Review](review.md), and the one under review is highlighted.
Delete sits on each row (shown on hover or focus) and asks first; touch
screens have no delete in the list, only in Review's Details. The empty state
is one sentence.
