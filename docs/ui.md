# UI direction

The web app is a quiet, dense instrument for one learner. It shows what
Corvus actually knows (sources, the index, git state, the provider) and never
invents a metric.

The visual language was taken from a Gemini Stitch prototype ("NoteLoom",
2026-11-27, kept outside the repo). That prototype was made without project
context, so only its look and a few patterns carried over. No code was copied.

## Tokens

Two themes share one set of variables: light (below) and dark, which redefines
every token in `styles/tokens.css`. The theme follows the system setting unless the
rail footer's switch picks Light or Dark; that choice is kept in localStorage
and applied in `index.html` before first paint. Components never hard-code a
color; soft fills and borders have their own tokens (`--primary-line`,
`--danger-soft`, `--warning-line` and so on). In dark mode `--primary` is
lighter for legible text, and filled buttons use `--primary-fill`.

| Token                                  | Value                             | Use                                                |
| -------------------------------------- | --------------------------------- | -------------------------------------------------- |
| `--bg`                                 | `#FAFBFD`                         | page canvas                                        |
| `--surface`                            | `#FFFFFF`                         | cards, messages, file view                         |
| `--surface-2`                          | `#F4F5F8`                         | left rail, composer, metadata strips               |
| `--ink`                                | `#1E2229`                         | body text                                          |
| `--ink-2`                              | `#62666D`                         | secondary text, timestamps, paths                  |
| `--line`                               | `#DEE1E6`                         | 1px hairline borders everywhere                    |
| `--primary`                            | `#5A5CE3`                         | the single accent: active nav, send, links to refs |
| `--primary-soft`                       | `#EFF1FF`                         | ref chips, hover fills, selected rows              |
| `--inverse`                            | `#22262D`                         | code blocks                                        |
| `--success` / `--warning` / `--danger` | `#217B44` / `#9A6100` / `#BE423F` | status beads only                                  |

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

Three columns: what Corvus reads (left), what you are doing (centre), and what
it produced (right).

```
┌ rail 248 ─────────────┬ main ─────────────────────────┬ panel ─────────────────┐
│ ◆ Corvus           [◧]│ title ▾ ⋯         [✎] [⌕] [▣] │ Library 2              │
│ ▾ Sources          [⚙]│                               │ [+ Quiz] [+ Flashcards]│
│ ▾ ⑂ sysprog main… ±1 ●│  chat or Review               │ ────────────────────── │
│   ▾ ch6             • │                               │ ☑ Ch.6 (v2)            │
│     ▤ load_buf.c    M │                               │   8 questions · 13%    │
│ ───────────────────── │                               │ ▤ Ch.6 notes · 15 cards│
│ ▾ Chats               │                               │                        │
│   Today               │                               │                        │
│    Quiz me on ch.6  ● │  [composer]                   │                        │
│ ◐ ☀ ☾             [⌨] │                               │                        │
└───────────────────────┴───────────────────────────────┴────────────────────────┘
```

The rail shows what Corvus reads, with the chats under it; the chat title
also switches chats ([ADR-0005](adrs/0005-sources-rail-thread-switcher.md)).
A file opens in the rail too, in place of the tree
([ADR-0007](adrs/0007-files-open-in-the-rail.md)):

```
┌ rail 520 ─────────────────────┬ main ─────────────────┬ panel ─────────────┐
│ ◆ Corvus                   [◧]│ title ▾ ⋯   [✎][⌕][▣] │ Library 2          │
│ ← Sources                  [⤢]│                       │ [+ Quiz] [+ Cards] │
│ sysprog / ch6 / load_buf.c  … │  chat or Review       │ ────────────────── │
│ L40–72 · 33 lines cited       │                       │ ☑ Ch.6 (v2)        │
│ 40  static int load_buf(…)    │                       │                    │
└───────────────────────────────┴───────────────────────┴────────────────────┘
```

- **Left rail (248px):** the "Corvus" wordmark and a Hide sidebar button, an
  **Add source** button, then two sections, **Sources** and **Chats**, then the
  footer. Hidden (`⌘B`), the
  top bar takes over a Show sidebar button; whether it is hidden is remembered.
  - Each section has a heading that opens or closes it (a chevron and its
    name). Above 820px they open independently. With both open each takes its
    content's height, so Chats sits right under a short source list; once they
    no longer fit, a section shorter than its share keeps its height and the
    other scrolls in the rest, and when both overflow they split the height,
    Sources taking 60% by default, with a hairline handle between them that
    moves the split (drag, arrow keys, double-click or Home to reset). With
    one open it takes the whole height and a closed Chats heading sits at the
    foot of the rail. In the phone's rail drawer only one is open at a time, and
    opening one closes the other. Which are open and the split are remembered.
    Each open section scrolls on its own. A closed heading keeps its signal:
    Sources shows the total `±N`, Chats the pulsing dot while a chat answers.
  - **Add source** is a full-width dashed slot (a plus in the accent colour)
    that opens the Add source dialog, a bottom sheet below 820px, titled "Add a
    source". It holds the same panel as the Sources page (below). Adding closes
    it and the new sources show up in the tree.
  - **Sources** has a Manage sources button on its heading (opens the
    Sources page). Each source is a row that says what kind it is, by its icon
    and its secondary line: a git repository has a branch icon (in the accent
    colour), its id, `main 40a0210` and `±N` uncommitted in the warning colour;
    a folder has a folder icon, its id and its file count; an uploaded file has
    a document icon, its id and its size, no watcher bead and nothing to
    expand: the row opens the file; a guide Corvus keeps
    ([ADR-0008](adrs/0008-guides-corvus-keeps.md)) has an open-book icon in
    the accent colour, its title (cut with an ellipsis before anything else
    gives way) and `12 sections`, no watcher bead and nothing to expand: the
    row opens the Reader (below) and is highlighted while you read it. New kinds (a PDF) get their own icon and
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
  - **An open file** replaces the Add source button, both sections and the
    footer (they stay mounted, so the tree keeps its open folders and scroll).
    A bar holds **← Sources**, which goes back to the tree (Esc too), and
    Expand, which opens the file browser; under it, the file viewer (File,
    below). The rail then takes its own width, 520px by default, resizable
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
  - **Chats** lists the chats newest first, the same list the title switcher
    shows (below): day groups, a filter, rename and delete. Between the
    filter and the newest chat sits a **New chat** row (a pen icon,
    highlighted like the open chat while a new, unsaved chat is showing).
    Picking a chat, or New chat, closes the rail drawer on a phone.
  - The footer holds the theme switch (System, Light, Dark) and, on screens
    with a keyboard, a keyboard shortcuts button (`?`).
- **Top bar (48px):** on Chat, the title is the **chat switcher**: the chat's
  title (or `New chat`) and a chevron. It opens a popover (a bottom sheet
  below 820px) with a Chats heading, a New chat button, and the chats newest
  first, grouped by day (Today, Yesterday, Previous 7 days, Older), with a
  title filter when there are several. Each row is one line: title and a short
  age (`5m`, `3h`), or a pulsing dot while it answers, with hover/focus
  actions to rename inline or delete (with confirmation); on touch screens
  rows are 44px and have no row actions. A turn keeps running on the server
  when you leave its chat: the switcher itself then carries the pulsing dot.
  A `⋯` menu beside an open chat's title renames it (inline in the bar) or
  deletes it. On Review the bar reads `Library` and on Sources `Sources`, and
  a Chats icon button opens the same switcher; the study screen shows the
  title, and below 820px Review hides the top bar altogether. On the right, a
  New chat button (left out of a phone's chat, where the title needs the room
  and the switcher and rail both start a chat), a search icon button that opens the command palette (`⌘K`,
  named in its tooltip only; no key chips in the chrome) and a toggle for the
  right panel (`⌘\`); the panel toggle shows a dot when a quiz or deck was
  saved while the Library was out of sight.
- **Main pane:** Chat, Review, the Reader or the Sources page. On the Reader
  the top bar reads the guide's title, and the right panel is hidden.
- **Right panel** (420px by default, resizable), beside Chat and Review only:
  the **Library**, under a one-line `Library 2` heading. Files open in the
  rail, not here. Whether the panel is open is remembered.
- **Below 1100px** the panel becomes a drawer over the main pane with a
  backdrop: closed by default, opened by the toggle, closed by the backdrop,
  its close button or Esc. **Below 820px** the rail is a drawer too (☰ in the
  top bar, closed again by any change of view), the panel takes the whole
  screen, and so does a file open in the rail.

## Views

1. **Chat.** Messages in a single column (max ~760px). User messages sit on the
   right in a soft-primary bubble with hover Copy and Edit-in-composer actions.
   Assistant answers sit on the canvas, not in a card, and render Markdown (tables, lists, syntax-highlighted code
   blocks with the language named in plain case, as written when Corvus doesn't know it, or no tag when there is none, and one-click Copy) with every `source:path#Lx-y`
   ref turned into a tinted mono chip (no icon; inline code is a plain soft
   fill, so the two never look alike) that previews the cited lines on hover and opens
   them in the rail on click. A bare `#L43` or `#L27-47` after a
   full ref is read as that file's lines and gets a chip too. Hovering an assistant message reveals
   Copy, Quiz on cited refs, and Regenerate actions, followed by the name of
   the model that produced it (`Opus 5.5 · high`); on touch screens that row
   is always shown, muted. Tool calls show as one
   muted line each (`→ search "load_buf"`), collapsed into "Used 5 tools" once
   the answer arrives. A failed turn ends with one line, `Failed: <reason>`, in
   the danger colour (`Stopped` when interrupted). An empty thread shows a
   heading and four suggested prompts as plain chips ("Where am I?", "What did
   I do this week?", "Review my latest code", "Quiz me on this week's work").
   With no sources yet, the chips give way to one line linking to Sources; with
   no agent CLI installed they are hidden, and the composer says why.
   The composer is one bordered box at the bottom: the text area, then one
   line with a single **model chip** (`Opus 5.5`, plus the effort and a bolt
   for fast mode when set, and the provider's name when more than one is
   installed; in its place a muted "Checking providers…" or "No agent CLI
   installed", or the server error in the danger colour) and a round send button that becomes stop while a turn runs.
   The chip opens one popover: Provider (installed ones only, with a muted
   "Not installed: …" line), Model (with each model's note), Effort (Auto or a
   level) and a Fast mode switch. The provider choice is sticky for new chats;
   model, effort and fast are saved per thread. The text area takes focus
   again when a turn ends. When a turn saves a quiz or deck, the answer shows
   a link row to it (kind icon, title, "Take quiz" or "Study"), and it appears
   at the top of the Library straight away.
   A new thread is titled from its first message (cut on a word boundary with
   `…`); if that first turn saves a quiz or deck, the thread takes its title.
2. **Library** (right panel). At the top, one row of plain buttons, one per
   kind Corvus can make: **+ Quiz** and **+ Flashcards**. Each opens the
   Generate dialog (below). New kinds get a button only when Corvus can make
   them (audio, slides and mind maps are non-goals). There is no kind filter;
   the row icon tells them apart.
   Below, one list of quizzes and decks, newest first. It is not grouped by the
   chat that made them; that link only shows in the Review header. Each row
   shows its kind's icon, title (two lines at most), item count, last quiz
   score as right out of total (`6/8`, the form used everywhere) or "not taken"
   (a deck: its card count, then `knew 7/15` once studied), age, and "· sources changed" in the warning colour
   when any cited source file has changed on disk since generation; hovering
   shows the scope. A row opens Review, and the one under review is
   highlighted. Delete sits on each row (shown on hover or focus) and asks
   first; touch screens have no delete in the list, only in Review's Details.
   The empty state is one sentence.
3. **File** (in the rail, see above). One header row: clickable path breadcrumbs (dropping
   whole leading folders when space is short, never cutting one mid-word) and
   five icon buttons, **Ask**, **Quiz**, **Cards**, **Wrap** and **Copy**
   (labels in tooltips). Wrap soft-wraps long lines under the text column; it
   starts on everywhere (panning sideways loses the line numbers and your
   place, and the rail is narrow) and is remembered once toggled (ASCII
   diagrams and tables need it off). A second, quiet line
   appears only when there is a range: `L6–10 · 5 lines cited` or `… selected`,
   with "Back to cited lines" and a clear button for a selection. Expand keeps
   the selection. Folder listings show only the breadcrumb. Syntax-highlighted,
   line-numbered mono text with the cited range tinted (no edge strip) and
   scrolled into view. Clicking a line number selects it; Shift+clicking selects a line range
   so Ask, Quiz, Cards and Copy target those exact lines. Clicking any parent
   folder in the breadcrumb opens the file browser there. Read-only.
   In a Markdown preview, a link whose target is a ref (`[p. 259](sysprog:…)`)
   is a ref chip with that label, and a link to a heading (`#where-did-my-terabyte-go`)
   scrolls to it. A guide's section, in the Reader, also renders its blocks: a
   **check** is a bordered box headed `Check 1`, `Check 2`… with its answer
   behind a **Show answer** disclosure; **Predict first** is a soft-primary box
   whose options are full-width buttons (44px on touch), and picking one shows
   `Right.` or `Not quite.` with that option's feedback (another can be picked
   after a wrong one); a **callout** is a left-ruled box with a bold title,
   tinted by kind (misconception in the danger colour, tip in success, warn in
   warning, beyond the book in the accent rule); **Key ideas** is a soft-primary
   recap; an **explorer card** is a dashed box, "Interactive explorer", its
   name, and "Opens on learn.nverk.me", opening the published page in a new tab.
   Answers aren't saved yet.
   **File browser** (dialog, from Browse on the Sources page, a breadcrumb
   folder, any folder ref, or Expand on an open file): the folder on the left
   with filter-as-you-type, the picked file on the right with the same actions.
   Ask, Quiz and Cards close it and act; "Show in sidebar" moves the file
   back to the rail. Below 820px it fills the screen and shows one pane at a
   time, with a back button from the file to its folder.
4. **Reader** (`#/read/:guide`, `#/read/:guide/:section`, optionally
   `/L12-20`; [ADR-0008](adrs/0008-guides-corvus-keeps.md)): a guide read as a
   book, in the main pane with no panel beside it. Type follows the site the
   guide came from: the system font at 17px, 1.65 line height, a 72-character
   measure, `##` headings with a hairline above.
   - **Contents** (the guide's row in the rail): `Guide · book pp. 247–310`,
     the title, the summary, a primary **Start reading** or **Continue:
     <section>** button, a ghost "The book's chapter" button (opens the
     citation sheet), then the sections as a numbered list, each with its page
     range and draft or reviewed, a check mark once opened, and the last one
     read numbered in the accent colour. A muted note says it's a rewrite kept
     by Corvus and where its explorers run.
   - **A section**: the guide's title (a link back to the contents), `Section
     4 of 12 · book pp. 253–257`, the title, its question as a lead line, a
     "You will be able to" box, ghost **Ask**, **Quiz** and **Cards** buttons
     (Ask puts the section's ref in the composer), the text with the guide's
     blocks, a Sources list (the book's pages with "Open the chapter", then
     each outside source as a link with what it was used for), and previous
     and next as two bordered cards (one column on a phone). Wider than about
     1080px, an "On this page" list of the section's headings sits beside the
     text, sticky. On a phone a bar at the foot holds previous, `4 / 12 ·
     Contents` and next.
   - A **book citation** opens a sheet over the page, from the right on a
     laptop and from the bottom on a phone (85% of the height), titled "Cited
     source", with the file viewer and an **Open in sidebar** button that moves
     it to the rail. A link to another section opens it. A ref to a guide
     section from anywhere (a chat answer, search, the palette) opens the
     Reader at that section, scrolls the cited block to the middle and tints it
     briefly.
   - The browser remembers each guide's last section, the scroll position of
     each section, and which were opened; a section reopens where you left it.
5. **Review** (`#/review/:id`), in the main pane with the panel beside it: a
   focused study mode, built first for a phone held in one hand. Every screen
   has a slim header, a scrolling body and a footer that keeps the main action
   in one place, within thumb reach. No uppercase labels, banners or key hints
   in the flow; the shortcuts are listed under `?`.
   - **Cover:** kind and count, the title, and where you stand (last score, or
     for a deck how many you knew last time, `Knew 7/15 · 19h ago`, or the
     question or card you stopped at), with Start, Resume or "Practice N
     missed" in the footer. A changed or missing cited file shows one quiet
     notice with Regenerate. Below sit a Shuffle switch (answers for a quiz,
     cards for a deck; remembered per browser) and a collapsed **Details** row
     with what it covers, the cited files (named with their folder,
     `chapter06/README.md`) and their saved short versions
     (`changed` or `missing` against the live tree), age, the model by name
     (`Opus 5.5`) and a link to its chat, past attempts, which open as a results review, and Delete.
   - **Quiz:** one question at a time under a close button, a progress bar and
     `3/8`. Choices are plain rows with a radio circle (no letter badges). Pick
     an answer (tap, `1`–`6` or `A`–`F`); **Check** marks it right or wrong
     (the circle becomes ✓ or ✗) and shows the explanation and its citations;
     **Continue** moves on (`Enter` does both). "I don't know" shows the answer
     and counts it as missed. Results show the score once (`6/8`, with "All
     correct" only when it is), a tap-to-expand review of each question
     (your answer, the answer and why), and "Retake N missed", a practice
     round that is not saved as an attempt.
   - **Flashcards:** one card at a time. Tapping the card, Show answer or
     `Space` reveals the back under the front; **Again** or **Got it** (`1`,
     `2`) rates it and moves on, and `←`/`→` step through. The end of a pass
     shows the score once, like a quiz (`7/15`, with "You knew every card"
     only when you did), lists the cards to go over again, with "Review N
     again". A full pass is saved as an attempt; a "Review N again" round is
     practice and isn't.
   - A run in progress is kept in the browser, so a reload or a phone dropping
     the tab resumes it from the cover. Leaving returns to the chat or page you
     were on before opening it.
6. **Command palette (`⌘K`) and keyboard shortcuts (`?`).** `⌘K` opens a quick
   switcher across chats, library items, actions, and live FTS5 trigram code
   search across all registered sources (snippets from Markdown files drop
   their markup and read in the sans face; shortcuts such as `Alt+N` show only
   where there is a keyboard). `?` opens the keyboard shortcut reference.
7. **Generate dialog** (a Base UI dialog; a bottom sheet below 820px, with 44px
   choices and a full-width Generate at the bottom). With a mouse the topic box
   takes focus; on a touch screen the sheet does, so the keyboard stays down
   until you tap the box. Header with the kind's
   name and a close button. Pill choices: **Number of questions / cards** (Fewer
   with its count, Standard, More with its count) and **Difficulty** (Easy,
   Medium, Hard), with Standard and Medium preselected, plus **Sources** (All,
   or one) when there is more than one source. Then "What should it cover?", a
   text area with one example as its placeholder and "Leave empty for this
   week's work" under it (a count written there still wins over the setting).
   The footer has Cancel and Generate (Ctrl+Enter); it runs in the open chat,
   or starts a new one. Generate turns the choices into one chat
   message (`generateRequest`) and sends it; generation always goes through the
   agent, and there is no separate generate endpoint. Esc, the close button or
   a backdrop click closes it.
8. **Sources** (`#/sources`), where sources are added, re-indexed and
   removed (the rail only browses them). A table: id, kind,
   root path, branch and HEAD, file and chunk counts, last indexed, watcher,
   and actions (Browse, Re-index, Remove as icon buttons with tooltips); below
   820px each source is a card with labelled 40px action buttons, lines that
   don't apply to its kind left out and "Indexed 5m ago" spelled out, and the
   page heading is left to the top bar. An
   uploaded file shows as kind `uploaded`, "Copy of <name>" for its path, and
   `—` for the watcher. The right panel is hidden here. "Add source" opens the
   add panel: a two-way switch, **Upload files** (the default) or **Folder or
   repo**.
   - **Upload files** ([ADR-0006](adrs/0006-uploaded-files-as-sources.md)):
     a dashed drop zone that is also the file picker (on a touch screen it only
     says "Choose Markdown files"); `.md`, `.markdown` or `.mdx`, up to 512 KB
     each. Each picked file gets a row: its name, size, a remove button and an
     ID taken from the file name, with `-2`, `-3`… when that id is taken. A file
     that can't be uploaded is struck through with the reason and skipped.
     "Add N files" uploads them one at a time; a file that fails keeps its row
     with the server's error, and the rest are added. Each file becomes its own
     source.
   - **Folder or repo:** the root path first, then the id, which follows the
     folder's name (slugged) until it is edited; kind, ignore globs and role
     globs sit under More options.

## Not in the UI

Notebooks, accounts, avatars, notifications, settings pages, sampling knobs
(temperature and the like), embeddings or throughput stats, podcasts,
pagination, and persistent FSRS spaced repetition.
