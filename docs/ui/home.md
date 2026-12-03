# Home page

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

`#/` is the entry route. It displays only the top bar and the notebook list (no
rail, panel, or chat).

```text
┌ ◆ Corvus ───────────────────────────────── ⚙ ┐
│                                              │
│  Notebooks                   [+ New notebook]│
│  ┌──────────────────────────────────────────┐│
│  │ ▧ Systems programming                  ⋯ ││
│  │ ▧ 3 sources · 26 chats · 2 in the library││
│  │   Active 2h ago                          ││
│  ├──────────────────────────────────────────┤│
│  │ Operating systems                      ⋯ ││
│  │ Empty · Created just now                 ││
│  └──────────────────────────────────────────┘│
└──────────────────────────────────────────────┘
```

- **Top bar:** Corvus wordmark and Settings gear button (same dialog as inside a
  notebook).
- **Notebook list:** sorted by most recently used. Each row links to
  `#/n/:id/chat`, showing the name, non-zero counts (sources, chats, library
  items), and last active time (or creation time if unused). A notebook with a
  cover shows a small thumbnail (56×40) before its name; removing the cover
  returns the row to the plain title. Covers are set from the `⋯` menu on the
  [notebook home](chat.md#notebook-home).
- **New notebook:** opens an inline name input above the list (`Enter` creates
  and opens the notebook, `Esc` cancels). IDs are slugified from the name and
  appear only in URLs.
- **Row `⋯` menu:**
  - **Rename:** inline input (`Enter` or blur saves, `Esc` cancels).
  - **Default model…:** dialog (bottom sheet below 820px) choosing between
    **Use global default** (showing the inherited provider/model) or **Choose
    for this notebook** (same fields as the composer chip, saved immediately).
  - **Delete:** confirmation noting that chats and library items are removed
    while git repos and folders on disk are untouched.
- **Touch & missing routes:** under `(pointer: coarse)`, the row `⋯` button and
  gear are 44px. Unknown notebook routes (`#/n/gone/…`) display a single-line
  message with a link back to `#/`.

Inside a notebook, the rail header shows the notebook name with an up-down
chevron that navigates back to `#/`.
