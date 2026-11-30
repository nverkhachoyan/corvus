# File viewer and file browser

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

## File viewer

A file opens in the rail, in place of the source tree (see the rail in
[Layout](../ui.md#layout)), and the same viewer appears in the file browser
and the Reader's citation sheet.

**Header.** One row: clickable path breadcrumbs (dropping whole leading
folders when space is short, never cutting one mid-word) and five icon
buttons, **Ask**, **Quiz**, **Cards**, **Wrap** and **Copy** (labels in
tooltips). Clicking any parent folder in the breadcrumb opens the file browser
there. Folder listings show only the breadcrumb.

**Range line.** A second, quiet line appears only when there is a range:
`L6–10 · 5 lines cited` or `… selected`, with "Back to cited lines" and a
clear button for a selection. Expand keeps the selection.

**Body.** Syntax-highlighted, line-numbered mono text with the cited range
tinted (no edge strip) and scrolled into view. Clicking a line number selects
it; Shift+clicking selects a line range so Ask, Quiz, Cards and Copy target
those exact lines. Read-only.

**Wrap** soft-wraps long lines under the text column. It starts on everywhere
(panning sideways loses the line numbers and your place, and the rail is
narrow) and is remembered once toggled (ASCII diagrams and tables need it
off).

## Markdown preview and guide blocks

In a Markdown preview, a link whose target is a ref (`[p. 259](sysprog:…)`)
is a ref chip with that label, and a link to a heading
(`#where-did-my-terabyte-go`) scrolls to it.

A guide's section, in the [Reader](reader.md), also renders its blocks:

- a **check** is a bordered box headed `Check 1`, `Check 2`… with its answer
  behind a **Show answer** disclosure;
- **Predict first** is a soft-primary box whose options are full-width buttons
  (44px on touch), and picking one shows `Right.` or `Not quite.` with that
  option's feedback (another can be picked after a wrong one);
- a **callout** is a left-ruled box with a bold title, tinted by kind
  (misconception in the danger colour, tip in success, warn in warning,
  beyond the book in the accent rule);
- **Key ideas** is a soft-primary recap;
- an **explorer** runs in place, as in [the Reader](reader.md#explorers); an
  `interactive` block for an explorer outside the catalog is a dashed card,
  "Interactive explorer", its name and "Opens on <host>", opening that page in
  a new tab.

Answers aren't saved yet.

## File browser

A dialog, opened from Browse on the Sources page, a breadcrumb folder, any
folder ref, or Expand on an open file: the folder on the left with
filter-as-you-type, the picked file on the right with the same actions. Ask,
Quiz and Cards close it and act; "Show in sidebar" moves the file back to the
rail. Below 820px it fills the screen and shows one pane at a time, with a
back button from the file to its folder.
