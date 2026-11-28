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

- **Left rail (248px):** "Corvus" wordmark with a small mark, nav (Chat,
  Sources, Library), a "New chat" button, then the chat threads, newest first,
  grouped by day (Today, Yesterday, Previous 7 days, Older). Each thread is one
  line: title and a short age (`5m`, `3h`), or a pulsing dot while it answers.
  The footer holds the theme switch (System, Light, Dark).
- **Top bar (48px):** breadcrumb of the current view, and the status ribbon for
  each git source: `sysprog · main · 40a0210 · clean`, with a bead that is green
  when the watcher is live.
- **Main pane:** the current view. The file view opens as a right-hand panel
  beside the chat when a ref is clicked, so the answer and its evidence are both
  visible. It opens full width on narrow screens.

## Views

1. **Chat.** Messages in a single column (max ~760px). User messages sit on the
   right in a soft-primary bubble. Assistant answers render Markdown (tables,
   lists, code) with every `source:path#Lx-y` ref turned into a mono chip that
   opens the file view at those lines. Tool calls show as one muted line each
   (`→ search "load_buf"`), collapsed into "used 5 tools" once the answer
   arrives. An empty thread shows four suggested prompts as cards ("Where
   am I?", "What did I do this week?", "Review my latest code", "Quiz me on
   this week's work"). The composer is one bordered box at the bottom: the
   text area, then a toolbar with a provider badge (`Claude Code 2.1.332`), a model
   picker (the provider's choices, `Default` preselected; saved per thread),
   an effort picker, a fast toggle, and a round send button that becomes stop
   while a turn runs. The text area takes focus again when a turn ends. Each answer shows the model that
   actually produced it as a small mono label. When a turn saves a quiz or deck, the answer
   shows a soft-primary link to it ("QUIZ · title · Take →").
2. **Sources.** A table: id, kind, root path, branch and HEAD, file and chunk
   counts, last indexed, and actions (re-index, remove). "Add source" opens a
   small form: id, path, ignore globs, role globs.
3. **File view.** Breadcrumb (`sysprog / exercises / chapter05 / main.c`),
   line-numbered mono text with the cited range highlighted and scrolled into
   view, and a header with the ref, **Quiz** and **Cards** buttons (generate on
   this ref), and a copy button. Read-only.
4. **Library.** A table of quizzes and decks: kind, title, item count, scope,
   cited files, model, created (links to the chat that made it), last quiz score,
   and actions (take/review, delete). A **Generate** form (kind, scope text,
   optional count) starts a new chat with the request, so generation streams
   like any answer and can be refined there. Generation always goes through the
   agent; there is no separate generate endpoint.
5. **Review** (`#/review/:id`). Header with kind, title, scope, model and age;
   a `FROM` strip of the cited files with their short versions. A quiz shows
   every question at once with lettered choices; Submit stores an attempt and
   reveals right/wrong, explanations and citation chips; past attempt scores are
   listed below. A deck shows one card at a time: Space reveals the back (with
   citations), ← / → move between cards. No spaced repetition in v1.

## Not in the UI (v1)

Notebooks, accounts, avatars, notifications, settings pages, sampling knobs
(temperature and the like), embeddings or throughput stats, podcasts, command
palette, pagination, spaced repetition, and stale-artifact warnings.
