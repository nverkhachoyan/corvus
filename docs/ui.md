# UI specification

Shared design tokens, interaction conventions, and shell layout for the Corvus
web app. Per-view specs live under [`ui/`](ui/) (see [Views](#views)).

## Tokens

Light and dark themes share one set of CSS variables in `styles/tokens.css`.
Theme follows the system setting unless overridden to Light or Dark in Settings
(stored in `localStorage` per browser and applied in `index.html` before first
paint). Components should use tokens rather than hard-coded colors; soft fills
and borders have dedicated tokens (`--primary-line`, `--danger-soft`,
`--warning-line`, etc.). In dark mode `--primary` is lightened for text
contrast, while filled buttons use `--primary-fill`.

| Token                                       | Value                             | Use                                                           |
| ------------------------------------------- | --------------------------------- | ------------------------------------------------------------- |
| `--bg`                                      | `#FAFBFD`                         | Page canvas                                                   |
| `--surface`                                 | `#FFFFFF`                         | Cards, messages, file viewer                                  |
| `--surface-2`                               | `#F4F5F8`                         | Left rail, composer, metadata strips                          |
| `--ink`                                     | `#1E2229`                         | Body text                                                     |
| `--ink-2`                                   | `#62666D`                         | Secondary text, timestamps, paths                             |
| `--line`                                    | `#DEE1E6`                         | 1px hairline borders                                          |
| `--primary`                                 | `#5A5CE3`                         | Accent: active nav, send, ref links                           |
| `--primary-soft`                            | `#EFF1FF`                         | Ref chips, hover fills, selected rows                         |
| `--inverse`                                 | `#22262D`                         | Code blocks                                                   |
| `--success` / `--warning` / `--danger`      | `#217B44` / `#9A6100` / `#BE423F` | Status indicators                                             |
| `--cat-1` … `--cat-6`                       | `#0A8FD1`, `#988710`, …           | Chart and explorer categories                                 |
| `--kind-quiz` / `-flashcards` / `-explorer` | `--cat-1` / `--cat-3` / `--cat-6` | Library item kinds, via `data-kind` (`--kind`, `--kind-soft`) |

### Conventions

- **Typography:** Inter for UI and prose; JetBrains Mono for code, refs, paths,
  hashes, branch names, and tool lines (ligatures disabled so `->`, `!=`, `>=`
  stay literal). Numbers use tabular figures. All font sizes come from the
  token scale (`--text-xs` 11px through `--text-5xl` 26px, plus `--text-display`
  56px for quiz scores). Fonts are self-hosted via `@fontsource`. Text tokens
  meet WCAG AA (4.5:1) in both themes.
- **Radii:** `--radius-sm` (4px) for controls/chips, `--radius-md` (8px) for
  cards/code, `--radius-lg` (12px) for popovers/dialogs/composer, `--radius-xl`
  (16px) for study cards/bottom sheets, `--radius-pill` for status beads and
  pills.
- **Elevation & motion:** Use 1px borders instead of drop shadows (popovers are
  the exception). Keep animations to short fades/slides; a single unlayered
  `prefers-reduced-motion` rule disables transitions and animations globally.
- **Labels & terminology:** Use sentence-case sans headings in `--ink-3`
  (`.section-label`); avoid all-caps labels and inline shortcut badges in
  chrome (shortcuts belong in tooltips and the `?` sheet). User-facing copy
  uses **chat**, while code and APIs use **thread**.
- **Touch & hover:** Under `(pointer: coarse)`, interactive targets are at
  least 40–44px (inline ref chips keep their line height with a larger hit
  area) and no action requires hover. Hover backgrounds are gated on
  `(hover: hover)`.
- **Accessibility:** Mark decorative icons `aria-hidden` and expose equivalent
  text to screen readers (e.g., checked quiz choices announce "your answer,
  incorrect" or "correct answer"; model notes act as descriptions; overlays
  return focus to their trigger on close).
- **Empty, loading, and error states:** Render via `StateLine` (single muted or
  danger-colored line with an optional "Try again" action, never an empty state
  beside an error). Network/proxy failures normalize to `"Can't reach the
  Corvus server."`, and the rail source tree collapses to `● Server offline`.

## Layout

Corvus opens on the [home page](ui/home.md) (notebook list). Inside a notebook
(`#/n/:id/…`), the shell has three columns: sources on the left, the active view
in the center, and the Library or companion panel on the right.

```text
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

Opening a file replaces the tree inside the left rail (widening it to 520px by
default):

```text
┌ rail 520 ─────────────────────┬ main ─────────────────┬ panel ─────────────┐
│ ◆ My notebook ⇅            [◧]│ title ▾ ⋯   [✎][⌕][▣] │ Library 2          │
│ ← Sources                  [⤢]│                       │ [+ Quiz] [+ Cards] │
│ sysprog / ch6 / load_buf.c  … │  chat                 │ ────────────────── │
│ L40–72 · 33 lines cited       │                       │ ☑ Ch.6 (v2)        │
│ 40  static int load_buf(…)    │                       │                    │
└───────────────────────────────┴───────────────────────┴────────────────────┘
```

- **Left rail (248px):**
  - Top row: notebook name (links back to the [home page](ui/home.md)) and
    sidebar toggle (`⌘B`, persisted; when hidden, the top bar shows a reveal
    button).
  - **Add source** dashed button: opens the Add source dialog (bottom sheet
    below 820px), sharing the panel from the [Sources page](ui/sources.md).
  - **Sources** list with a Manage sources button:
    - Git source: branch icon, id, branch/short SHA, `±N` uncommitted count in
      warning color, watcher indicator, expandable file tree (uncommitted files
      tagged `M`/`A`/`D`/`R`/`U`, parent folders dotted).
    - Folder source: folder icon, id, file count, watcher indicator, expandable
      tree.
    - Uploaded file: document icon, id, size; clicking opens the file directly.
    - Book source: book icon, truncated title, expandable chapter list (each
      row opens the chapter in the [Reader](ui/reader.md); active chapter is
      highlighted, and a collapsed active book shows an accent dot).
    - Tree expansion state persists per browser. Rows are 28px tall (44px on
      touch). Empty state shows `● Add a source`.
    - **Filter files** box above the list: while it has text, the tree is
      replaced by the repository, folder and upload files whose ref holds every
      word (books are left out), grouped under their source with their folder
      dimmed; `Esc` clears it.
    - A file opened from anywhere (a ref chip, search, the agent) is revealed:
      its source and folders expand, and its row is marked. Going back to the
      tree keeps the last file marked and scrolls it into view.
  - **Open file in rail:** swaps in the [file viewer](ui/file.md) while keeping
    the tree mounted underneath (preserving scroll/expansion). Top bar has
    **← Sources** (`Esc` also closes) and **Expand** (opens the full file
    browser). Resizable (default 520px, double-click resets), guaranteeing at
    least 360px for main and 320px for a docked panel. If the rail was hidden
    when a citation opened a file, the back button reads **× Close** and
    re-hides the rail.
  - Footer: **Settings** gear and keyboard shortcuts button (`?`, hidden on
    touch-only devices).
- **Top bar (48px):**
  - On Chat, the title acts as the **chat switcher** (popover on desktop, bottom
    sheet below 820px) listing **New chat** and threads grouped by day (Today,
    Yesterday, Previous 7 days, Older) with a title filter when long. Active
    server turns show a pulsing dot on their row and on the switcher/Chats
    button from any view. Hover/focus row actions support inline rename and
    delete (disabled on touch). A `⋯` menu beside an open chat title also
    renames or deletes it.
  - On Review, Sources, and Reader, the bar shows `Library`, `Sources`, or the
    book title plus a Chats icon button opening the same switcher. Below 820px,
    Review hides the top bar.
  - Right controls: **New chat** (omitted on mobile Chat), command palette
    button (`⌘K`), and right-panel toggle (`⌘\`, badged with a dot when a new
    artifact is saved while hidden).
- **Main pane:** renders Chat, Review, Reader, Sources, or PDF ingest.
- **Right panel (420px default, resizable, visibility persisted):**
  - Beside Chat: **Library** and **Study log** tabs.
  - Beside Reader and Review: the **companion** (Chat, Notes on Reader only,
    Study log, and Library tabs); toggle tooltip reads "Study panel".
- **Responsive breakpoints:**
  - **Below 1100px:** right panel becomes an overlay drawer with backdrop
    (closed by default; dismissed via toggle, backdrop, close button, or `Esc`).
  - **Below 820px:** left rail also becomes a drawer (`☰` in top bar, closed on
    navigation); the panel and open rail files span full width. Review hides
    the top bar and adds a chat button to its own header.

## Views

- [Home page](ui/home.md) — notebook list (`#/`)
- [Chat](ui/chat.md) — messages, thinking blocks, inline explorers, composer
- [Library](ui/library.md) — quizzes, flashcards, audio overviews, and saved explorers
- [File viewer and file browser](ui/file.md) — inline rail viewer and modal
  browser
- [Reader](ui/reader.md) — chapter contents, sections, annotations, asides,
  companion
- [Review](ui/review.md) — quiz and flashcard study flows
- [Podcasts](ui/podcast.md) — two-host audio overviews, player, and transcript
- [Command palette and shortcuts](ui/palette.md) — `⌘K` search/switcher and `?`
  help
- [Generate dialog](ui/generate.md) — quiz/flashcard prompt builder
- [Sources page](ui/sources.md) — source management table and add panel
- [Book from a PDF](ui/pdf.md) — PDF upload, chapter review, extraction progress
- **Settings dialog** (bottom sheet below 820px, opened from the gear button):
  titled sections, each a bordered card of rows (label and one-line note on the
  left, control or value on the right; the control wraps under the label on
  narrow screens), in this order:
  - **Appearance:** **Theme**, System, Light, or Dark (stored per browser).
  - **Chat:** **Show thinking** switch (on by default, synced via server
    settings).
  - **Default model:** Provider, Model, Effort, and Fast mode fields saved
    immediately; applies globally unless overridden per notebook. Shows a
    fallback notice under the card when the configured CLI is missing.
  - **Background work:** **Same as chat** (the default) or **Choose a model**,
    which shows the same fields. Notebook overviews, podcast scripts and book
    fixes run on it.
  - **About:** version and the commit the server runs, with a note when this
    page was built from another commit.
  - A notebook's **Default model…** dialog uses the same card.

## Out of scope for the UI

Accounts, avatars, notification feeds, separate settings pages, LLM sampling
controls (temperature, top-p), token/throughput metrics, pagination,
and FSRS spaced-repetition controls.
