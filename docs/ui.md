# UI direction

The web app is a quiet, dense instrument for one learner. It shows what
Corvus actually knows (sources, the index, git state, the provider) and never
invents a metric.

This file holds what every screen shares: tokens, conventions and the layout.
Each view's behaviour is specified in its own file under [`ui/`](ui/), listed
under [Views](#views).

The visual language was taken from a Gemini Stitch prototype ("NoteLoom",
2026-11-27, kept outside the repo). That prototype was made without project
context, so only its look and a few patterns carried over. No code was copied.

## Tokens

Two themes share one set of variables: light (below) and dark, which redefines
every token in `styles/tokens.css`. The theme follows the system setting unless
Settings picks Light or Dark; that choice is kept in localStorage, per browser,
and applied in `index.html` before first paint. Components never hard-code a
color; soft fills and borders have their own tokens (`--primary-line`,
`--danger-soft`, `--warning-line` and so on). In dark mode `--primary` is
lighter for legible text, and filled buttons use `--primary-fill`.

| Token                                       | Value                             | Use                                                           |
| ------------------------------------------- | --------------------------------- | ------------------------------------------------------------- |
| `--bg`                                      | `#FAFBFD`                         | page canvas                                                   |
| `--surface`                                 | `#FFFFFF`                         | cards, messages, file view                                    |
| `--surface-2`                               | `#F4F5F8`                         | left rail, composer, metadata strips                          |
| `--ink`                                     | `#1E2229`                         | body text                                                     |
| `--ink-2`                                   | `#62666D`                         | secondary text, timestamps, paths                             |
| `--line`                                    | `#DEE1E6`                         | 1px hairline borders everywhere                               |
| `--primary`                                 | `#5A5CE3`                         | the single accent: active nav, send, links to refs            |
| `--primary-soft`                            | `#EFF1FF`                         | ref chips, hover fills, selected rows                         |
| `--inverse`                                 | `#22262D`                         | code blocks                                                   |
| `--success` / `--warning` / `--danger`      | `#217B44` / `#9A6100` / `#BE423F` | status beads only                                             |
| `--cat-1` … `--cat-6`                       | `#0A8FD1`, `#988710`, …           | series and categories in charts and explorers                 |
| `--kind-quiz` / `-flashcards` / `-explorer` | `--cat-1` / `--cat-3` / `--cat-6` | library item kinds, via `data-kind` (`--kind`, `--kind-soft`) |

- **Type:** Inter for prose, UI, labels, counts and ages; JetBrains Mono only
  for code, refs, paths, hashes, branch names and tool-call lines. Numbers use
  tabular figures. Every size is a token (`--text-xs` 11px, `-sm` 12, `-md` 13,
  `-base` 14, `-lg` 15, `-xl` 16, `-2xl` 18, `-3xl` 20, `-4xl` 24, `-5xl` 26,
  `-display` 56 for the quiz score); no one-off or half-pixel sizes. Fonts are
  self-hosted (`@fontsource`), not loaded from Google. Mono text has no
  ligatures, so `->`, `!=` and `>=` read as typed. Every text token reaches
  WCAG AA (4.5:1) on the surfaces it sits on, in both themes.
- **Shape:** `--radius-sm` 4px on inputs, buttons and chips; `--radius-md` 8px
  on cards and code; `--radius-lg` 12px on popovers, dialogs and the composer;
  `--radius-xl` 16px on study cards, choices and bottom sheets;
  `--radius-pill` for status beads, choice pills and prompt chips.
- **Depth:** borders, not shadows. Only popovers get a soft shadow.
- **Motion:** short fades and slides only; under `prefers-reduced-motion` one
  global rule turns off every animation and transition.
- **Labels:** none in uppercase or mono. Group headings (Today, Code & notes)
  are small sentence-case sans text in `--ink-3` (`.section-label`). No key
  chips in the chrome: shortcuts live in tooltips and the `?` sheet. Details
  that aren't needed to act sit behind a toggle or a hover, not in a strip.
- **Words:** the UI says _chat_, never _thread_ or _conversation_ (those
  stay in code and the API).
- **Touch:** under `(pointer: coarse)` every control is at least 40–44px
  (ref chips inline in prose keep their line height and get a taller invisible
  hit area), and nothing needs hover. Hover fills apply only under
  `(hover: hover)`, so a tap never leaves a control looking hovered.
- **Screen readers:** icons are decorative (`aria-hidden`) and anything they
  mean is said in words: after Check each quiz choice says "your answer,
  incorrect" or "correct answer"; a radio's note (a model's "Best for…") is
  its description, not its name; a full-card tap target is hidden so only the
  footer's Show answer is announced. Popovers, menus and dialogs return focus
  to what opened them.
- **States:** loading, empty and error states are one quiet line each
  (`StateLine`): muted text, or danger-coloured text for an error, with a
  "Try again" link where retrying helps. No boxes or banners, and an empty
  state never shows beside an error. When the server can't be reached, every
  view says the same thing, "Can't reach the Corvus server." (the browser's
  "Failed to fetch" / "Load failed" and the dev proxy's 502 are never shown),
  and the rail's source tree becomes one `● Server offline` line.

## Layout

Corvus opens on the [home page](ui/home.md), a list of notebooks. Inside a
notebook (`#/n/:id/…`) the layout has three columns: what Corvus reads (left),
what you are doing (centre), and what it produced (right).

```
┌ rail 248 ─────────────┬ main ─────────────────────────┬ panel ─────────────────┐
│ ◆ My notebook ⇅    [◧]│ title ▾ ⋯         [✎] [⌕] [▣] │ Library 2              │
│ [+ Add source        ]│                               │ [+ Quiz] [+ Flashcards]│
│ Sources            [⚙]│  chat                         │ ────────────────────── │
│ ▾ ⑂ sysprog main… ±1 ●│                               │ ☑ Ch.6 (v2)            │
│   ▾ ch6             • │                               │   8 questions · 13%    │
│     ▤ load_buf.c    M │                               │ ▤ Ch.6 notes · 15 cards│
│ › ▥ System Programm…  │                               │                        │
│                       │                               │                        │
│                       │  [composer]                   │                        │
│ ⚙                 [⌨] │                               │                        │
└───────────────────────┴───────────────────────────────┴────────────────────────┘
```

The rail shows only what Corvus reads; chats live behind the top bar's chat
switcher. A file opens in the rail too, in place of the tree:

```
┌ rail 520 ─────────────────────┬ main ─────────────────┬ panel ─────────────┐
│ ◆ My notebook ⇅            [◧]│ title ▾ ⋯   [✎][⌕][▣] │ Library 2          │
│ ← Sources                  [⤢]│                       │ [+ Quiz] [+ Cards] │
│ sysprog / ch6 / load_buf.c  … │  chat                 │ ────────────────── │
│ L40–72 · 33 lines cited       │                       │ ☑ Ch.6 (v2)        │
│ 40  static int load_buf(…)    │                       │                    │
└───────────────────────────────┴───────────────────────┴────────────────────┘
```

- **Left rail (248px):** the open notebook's name, which leads back to the
  [home page](ui/home.md), and a Hide sidebar button, an **Add source**
  button, then **Sources**, taking the whole height and scrolling on its own,
  then the footer. Hidden (`⌘B`), the top bar takes over a Show sidebar
  button; whether it is hidden is remembered. Chats aren't in the rail: they
  are one step away from every view in the top bar's chat switcher (or its
  Chats button), the `⌘K` palette and the companion's chat select.
  - **Add source** is a full-width dashed slot (a plus in the accent colour)
    that opens the Add source dialog, a bottom sheet below 820px, titled "Add a
    source". It holds the same panel as the [Sources page](ui/sources.md). Adding closes
    it and the new sources show up in the tree.
  - **Sources** is a plain heading with a Manage sources button (opens the
    Sources page). Each source is a row that says what kind it is, by its icon
    and its secondary line: a git repository has a branch icon (in the accent
    colour), its id, `main 40a0210` and `±N` uncommitted in the warning colour;
    a folder has a folder icon, its id and its file count; an uploaded file has
    a document icon, its id and its size, no watcher bead and nothing to
    expand: the row opens the file; a book Corvus keeps has an open-book icon in the
    accent colour and its title (cut with an ellipsis before anything else
    gives way), no watcher bead, and a chevron: it expands to its chapters,
    one indented row each with the chapter's number and title. A chapter row
    opens its contents page in the [Reader](ui/reader.md) (closing the drawer
    on a phone) and is highlighted while you read it; a collapsed book you're
    reading shows a small accent dot. New kinds (a PDF) get their own icon and
    line the same way. When the rail is narrow the secondary line drops whole
    pieces (the hash first, then the branch) rather than cutting one short. The
    row ends with the watcher bead, and its tooltip has the path and watcher
    state.
  - A row expands into the source's file tree. Folders expand in place
    (loaded as they open, refetched when the source's files change) and are
    remembered per browser. In a git source, uncommitted files are named in
    the warning colour with a letter (`M`, `A`, `D`, `R`, `U` for untracked;
    spoken in words), and folders that contain changes get a small dot. A file
    opens in the rail, in place of the tree (below), on every page. Rows are
    28px, 44px on touch screens.
  - **An open file** replaces the Add source button, Sources and the
    footer (they stay mounted, so the tree keeps its open folders and scroll).
    A bar holds **← Sources**, which goes back to the tree (Esc too), and
    Expand, which opens the file browser; under it, the [file viewer](ui/file.md). The rail then takes its own width, 520px by default, resizable
    (drag, double-click to reset) and remembered, always leaving the main view
    360px and a docked Library 320px. Source rows, ref chips, quiz citations,
    search results and the file browser's "Show in sidebar" all open files
    here. With the rail hidden, a cited file still opens it, the bar's first
    button reads **× Close**, and closing the file hides the rail again;
    hiding the rail (`⌘B`) closes the file. On a laptop the file stays open
    across chats and views. On a phone it fills the rail drawer; Back shows
    the tree in the same drawer, and closing the drawer (or any change of
    view) closes the file.
  - With no sources the section is one `● Add a source` line (it opens the
    dialog); while the server
    can't be reached, one `● Server offline` line.
  - The footer holds a gear that opens **Settings** and, on screens with a
    keyboard, a keyboard shortcuts button (`?`).
- **Top bar (48px):** on Chat, the title is the **chat switcher**: the chat's
  title (or `New chat`) and a chevron. It opens a popover (a bottom sheet
  below 820px) with a Chats heading, a New chat button, and the chats newest
  first, grouped by day (Today, Yesterday, Previous 7 days, Older), with a
  title filter when there are several. Each row is one line: title and a short
  age (`5m`, `3h`), or a pulsing dot while it answers, with hover/focus
  actions to rename inline or delete (with confirmation); on touch screens
  rows are 44px and have no row actions. A turn keeps running on the server
  when you leave its chat: the switcher (or the Chats button) then carries
  the pulsing dot, on every view.
  A `⋯` menu beside an open chat's title renames it (inline in the bar) or
  deletes it. On Review the bar reads `Library`, on Sources `Sources` and in
  the Reader the book's title, and a Chats icon button opens the same
  switcher; the study screen shows the
  title, and below 820px Review hides the top bar altogether. On the right, a
  New chat button (left out of a phone's chat, where the title needs the room
  and the switcher starts a chat), a search icon button that opens the command palette (`⌘K`,
  named in its tooltip only; no key chips in the chrome) and a toggle for the
  right panel (`⌘\`); the panel toggle shows a dot when a quiz or deck was
  saved while the Library was out of sight.
- **Main pane:** Chat, Review, the Reader or the Sources page. On the Reader
  the top bar reads the book's title.
- **Right panel** (420px by default, resizable): beside Chat, the
  [Library](ui/library.md) alone, under a one-line `Library 2` heading (the
  centre already is the chat); beside the Reader and Review, the
  **companion**: Chat, Notes (Reader only) and Library tabs, with one chat
  that follows you (see [Reader](ui/reader.md#companion)); the toggle then
  reads "Study panel". Files open in the rail, not here. Whether the panel is
  open is remembered.
- **Below 1100px** the panel becomes a drawer over the main pane with a
  backdrop: closed by default, opened by the toggle, closed by the backdrop,
  its close button or Esc. **Below 820px** the rail is a drawer too (☰ in the
  top bar, closed again by any change of view), the panel takes the whole
  screen, and so does a file open in the rail. Review hides the top bar there,
  so its own header has a chat button that opens the companion.

## Views

Each view has its own spec under [`ui/`](ui/):

- [Home page](ui/home.md), the notebook list Corvus opens on
- [Chat](ui/chat.md)
- [Library](ui/library.md)
- [File viewer and file browser](ui/file.md)
- [Reader](ui/reader.md)
- [Review](ui/review.md)
- [Command palette and shortcuts](ui/palette.md)
- [Generate dialog](ui/generate.md)
- [Sources page](ui/sources.md)
- [Book from a PDF](ui/pdf.md), uploading a PDF and turning it into a book
- **Settings**, from the rail footer's gear or the home page's: a dialog (a
  bottom sheet below 820px) with three groups. **Default model** is the
  composer chip's fields (Provider, Model, Effort, Fast mode), saved as you
  pick, which every device and server job follows unless a notebook has its
  own; a muted line notes a fallback ("Grok CLI isn't installed · using
  Claude Code · Opus 5.5"). **Answers** has a **Show thinking** switch (on,
  for every device) for the [Thinking blocks](ui/chat.md#thinking).
  **Theme** is System, Light or Dark, just for this browser.

## Not in the UI

Accounts, avatars, notifications, settings pages beyond the one Settings
dialog, sampling knobs
(temperature and the like), embeddings or throughput stats, podcasts,
pagination, and persistent FSRS spaced repetition.
