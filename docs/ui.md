# UI direction

The web app is a quiet, dense instrument for one learner. It shows what
Corvus actually knows (sources, the index, git state, the provider) and never
invents a metric.

The visual language was taken from a Gemini Stitch prototype ("NoteLoom",
2026-11-27, kept outside the repo). That prototype was made without project
context, so only its look and a few patterns carried over. No code was copied.

## Tokens

Two themes share one set of variables: light (below) and dark, which redefines
every token in `styles.css`. The theme follows the system setting unless the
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
| `--success` / `--warning` / `--danger` | `#217B44` / `#AB6C00` / `#BE423F` | status beads only                                  |

- **Type:** Inter for prose and UI; JetBrains Mono for refs, paths, hashes,
  branch names, counts, labels and code. Numbers use tabular figures. Fonts are
  self-hosted (`@fontsource`), not loaded from Google.
- **Shape:** 4px radius on inputs, buttons and chips; 8px on cards and code;
  pills only for status beads.
- **Depth:** borders, not shadows. Only popovers get a soft shadow.
- **Labels:** small uppercase mono labels (`SOURCES`, `HEAD 40a0210`) for
  metadata, as in the prototype.

## Layout

Three columns: what you have (left), what you are doing (centre), and what it
produced or cites (right).

```
┌ rail 248 ─────────┬ main ───────────────────┬ panel ─────────────────┐
│ ◆ Corvus       [✎]│ title             [▣]   │ [Library 2] [main.c ×] │
│ [Threads|Sources] │                         │ THIS CHAT              │
│ TODAY             │  chat or Review         │  QUIZ  Ch.6 (v2)       │
│  Quiz me on…    ● │                         │        8 questions·13% │
│  What did I do…   │                         │ OTHER CHATS            │
│ ● sysprog main ±1 │  [composer]             │ [✦ Generate…]          │
│ THEME  ◐ ☀ ☾      │                         │                        │
└───────────────────┴─────────────────────────┴────────────────────────┘
```

- **Left rail (248px):** the "Corvus" wordmark and a New chat icon button,
  then a **Threads | Sources** tab switch (the choice is remembered in
  localStorage).
  - **Threads** lists chats, newest first, grouped by day (Today, Yesterday,
    Previous 7 days, Older). Each is one line: title and a short age (`5m`,
    `3h`), or a pulsing dot while it answers. A turn keeps running on the
    server when you leave its chat; the dot shows where, and the Threads tab
    itself shows the dot while Sources is open.
  - **Sources** shows each source as a small card: watcher bead, id, kind,
    branch · HEAD · uncommitted count, files and chunks, and when it was last
    indexed, with a re-index button. "Add or remove sources" opens the Sources
    page.
  - The footer holds one status line per git source (`● sysprog main 40a0210
    ±1`, which opens the Sources tab) and the theme switch (System, Light,
    Dark).
- **Top bar (48px):** the current chat's title (or `New chat`, or `Sources`).
  On Review it reads `chat title / artifact title`, and the chat title links
  back to that chat. On the right, a toggle for the right panel; it shows a dot
  when a quiz or deck was saved while the Library was out of sight.
- **Main pane:** Chat, Review or the Sources page.
- **Right panel** (`clamp(380px, 40%, 640px)`), beside Chat and Review only:
  - a **Library** tab, always there, with its count;
  - a **File** tab, named after the file, when a ref is open. It has a close
    button, and Esc closes it.
  - The file belongs to the view that opened it: changing chat or view closes
    it. Whether the panel is open is remembered.
- **Below 1100px** the panel becomes a drawer over the main pane with a
  backdrop: closed by default, opened by the toggle or a ref, closed by the
  backdrop or Esc. **Below 820px** the rail is a drawer too (☰ in the top
  bar), the panel takes the whole screen, and the composer toolbar shows the
  provider as a bead with a tooltip so it stays on one line.

## Views

1. **Chat.** Messages in a single column (max ~760px). User messages sit on the
   right in a soft-primary bubble. Assistant answers render Markdown (tables,
   lists, code) with every `source:path#Lx-y` ref turned into a mono chip that
   opens it in the panel's File tab. Tool calls show as one muted line each
   (`→ search "load_buf"`), collapsed into "used 5 tools" once the answer
   arrives. An empty thread shows four suggested prompts as cards ("Where
   am I?", "What did I do this week?", "Review my latest code", "Quiz me on
   this week's work"). The composer is one bordered box at the bottom: the
   text area, then a toolbar with a provider badge (`Claude Code 2.1.332`), a
   model picker (the provider's choices, `Default` preselected; saved per
   thread), an effort picker, a fast toggle, and a round send button that
   becomes stop while a turn runs. The text area takes focus again when a turn
   ends. Each answer shows the model that actually produced it as a small mono
   label. When a turn saves a quiz or deck, the answer shows a soft-primary
   link to it ("QUIZ · title · Take →"), and it appears in the Library tab
   straight away, under "This chat".
2. **Library** (panel tab). Quizzes and decks, newest first: those made in the
   chat in view (or the chat behind the artifact under review) under "This
   chat", the rest under "Other chats" (or "Recent"). Each row shows kind,
   title (two lines at most), item count, last quiz score or "not taken", and
   age; hovering shows the scope. A row opens Review, and the one under review
   is highlighted. Delete sits on each row (shown on hover or focus) and asks
   first. At the bottom, **Generate** opens a small form (Quiz | Cards, scope,
   optional count) that sends the request in the open chat, or in a new chat
   from Review. Generation always goes through the agent; there is no separate
   generate endpoint.
3. **File** (panel tab). The path on the first line (it drops leading folders
   before the file name when space is short), then the ref and line count with
   **Quiz**, **Cards** and **Copy ref**. Line-numbered mono text with the cited
   range highlighted and scrolled into view. Read-only. Quiz and Cards fill in
   the composer of the open chat ("Make a quiz on sysprog:a.c#L1-9.") so the
   request can be edited before sending; from Review they open a new chat with
   it filled in.
4. **Review** (`#/review/:id`), in the main pane with the panel beside it.
   Header with kind, title, scope, model and age (linking to its chat); a
   `FROM` strip of the cited files with their short versions, which open in the
   File tab. A quiz shows every question at once with lettered choices; Submit
   stores an attempt and reveals right/wrong, explanations and citation chips;
   past attempt scores are listed below. A deck shows one card at a time: Space
   reveals the back (with citations), ← / → move between cards. No spaced
   repetition in v1. Leaving goes back to the chat that made it.
5. **Sources** (`#/sources`), for the rare changes. A table: id, kind, root
   path, branch and HEAD, file and chunk counts, last indexed, and actions
   (re-index, remove). "Add source" opens a small form: id, path, ignore globs,
   role globs. The right panel is hidden here.

## Not in the UI (v1)

Notebooks, accounts, avatars, notifications, settings pages, sampling knobs
(temperature and the like), embeddings or throughput stats, podcasts, command
palette, pagination, spaced repetition, and stale-artifact warnings.
