# File viewer and file browser

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

## File viewer

Files open inside the left rail in place of the source tree (see
[Layout](../ui.md#layout)). The same component is reused in the file browser
dialog and the Reader's citation sheet.

- **Header:** clickable path breadcrumbs (eliding whole leading folders when
  narrow; clicking a folder opens the file browser there) and five icon buttons
  with tooltips: **Ask**, **Quiz**, **Cards**, **Wrap**, and **Copy**. Folder
  listings show only the breadcrumb.
- **Range bar:** shown when a line range is cited or selected (`L6–10 · 5 lines
  cited` / `selected`), with actions to return to the cited range or clear the
  selection. Expanding to the file browser preserves selection.
- **Body:** read-only, line-numbered, syntax-highlighted mono text with cited
  lines tinted and scrolled into view. Clicking a line number selects it;
  Shift+clicking selects a range targeted by Ask, Quiz, Cards, and Copy. On a
  touch screen, tapping a second line number extends the picked line to a
  range, and tapping the picked line again clears it.
- **Wrap:** soft-wraps long lines under the text column. Defaults to on and
  persists once toggled.

## Markdown preview

In Markdown previews, links targeting refs (`[p. 259](sysprog:…)`) render as
labeled ref chips, and `#anchor` links scroll to matching headings. Raw book
files show their block markers; books are normally read in the
[Reader](reader.md).

## File browser

Modal dialog opened from **Browse** on the Sources page, a breadcrumb folder, a
folder ref, or **Expand** on an open rail file. Shows a filterable folder tree
on the left and the file viewer on the right. Ask, Quiz, and Cards close the
dialog and act; **Show in sidebar** moves the file back to the rail. Below
820px, it runs full-screen showing one pane at a time with a back button.
