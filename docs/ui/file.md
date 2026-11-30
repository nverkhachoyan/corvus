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

## Markdown preview

In a Markdown preview, a link whose target is a ref (`[p. 259](sysprog:…)`)
is a ref chip with that label, and a link to a heading
(`#where-did-my-terabyte-go`) scrolls to it. A book's files show their block
markers in the raw view; the [Reader](reader.md) is where a book is read.

## File browser

A dialog, opened from Browse on the Sources page, a breadcrumb folder, any
folder ref, or Expand on an open file: the folder on the left with
filter-as-you-type, the picked file on the right with the same actions. Ask,
Quiz and Cards close it and act; "Show in sidebar" moves the file back to the
rail. Below 820px it fills the screen and shows one pane at a time, with a
back button from the file to its folder.
