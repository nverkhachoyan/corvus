# Chat

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

## Messages

Messages render in a single column (max ~760px). User messages align right in a
borderless, rounded soft-primary bubble with Copy and Edit-in-composer actions
on hover. A long prompt (over ten lines or 700 characters) is clipped to about
ten lines under a fade, with **Show more**.

Assistant replies sit directly on the canvas and render Markdown (tables, lists,
syntax-highlighted code blocks with optional language label and Copy button).

- **Citation chips:** `source:path#Lx-y` renders as a tinted mono chip (distinct
  from plain inline code) that previews cited lines on hover and opens the file
  in the rail on click. Shorthand `#L43` or `#L27-47` after a full ref resolves
  to the same file. Book block refs (`source:ch06/…md#b4cbbea`) render as sans
  chips labeled with section title and printed page (`The statx() System Call ·
  p. 281`), previewing the paragraph on hover and opening it in the Reader on
  click (shorthand `#b…` follows the preceding book ref).
- **Message actions:** hover reveals Copy, Quiz on cited refs, **Pin** (when the
  message cites a book passage), and Regenerate (last answer only), alongside
  the model label with its brand mark (`✳ Opus 5.5 · high`). Always visible
  (muted) on touch screens.
- **Answer versions:** Regenerate answers the same question again rather than
  posting it twice. The new answer streams in the old one's place, and the
  answers share one card with an always-visible `‹ 2 / 3 ›` pager at the start
  of the action row. The latest version is what the agent remembers.
- **Streaming caret:** while text streams, a small pulsing dot follows the last
  paragraph, heading or list item (still under reduced motion). Each streamed
  delta re-renders only the live answer: earlier answers and questions are
  memoized (`AnswerCard`, `UserMessage`, `Markdown`), and their handlers stay
  the same function across renders (`createRowHandlers`), so a long chat costs
  no more per delta than a short one. Within the live answer, chat markdown is
  parsed block by block (`markdownBlocks` splits at blank lines that end every
  open block, so the result matches one parse), and each block is memoized, so
  a delta re-parses only the last block and a long answer streams as cheaply
  as a short one. Text with link or footnote definitions, and Reader pages,
  parse in one piece. Blocks parse with `mdast-util-from-markdown` and GFM and
  render straight to React (`ui/markdownRender.ts`, the same elements
  react-markdown gave, pinned by `markdown.golden.test.ts`); a block's tree is
  kept while only the active ref or handlers change.
- **Tool calls:** each tool call renders as a single readable row with an icon
  and elapsed duration when over 0.5s (e.g., `Searched “statx birth time” · 5
  hits`, `Read The statx() System Call · p. 279`). Expanding shows the result
  with ref chips and highlighted matches (save/explorer tools expand only on
  failure; unknown tools show raw name and arguments). When the answer finishes,
  tool rows collapse into a one-line summary (`Searched 2 · read 5 · saved a
  quiz · 18s`, plus `· 1 failed` in danger color if any failed). Failed or
  stopped turns append `Failed: <reason>` (or `Stopped`), naming any tool that
  was still running.
- **Unanswered questions:** when a turn ends before any answer text is saved,
  the failure line carries **Try again**; reopened later, the chat ends with
  `No answer was saved for this question.` and the same button. Trying again
  answers the stored question in place (the turn's `retry` flag) rather than
  posting it a second time.

### Study log chips

When the agent saves to the study log (`log_study`), the answer ends with a
list labeled "Saved to the study log": one chip per entry with its kind icon,
the change (`Logged`, `Updated`, `Resolved`, `Reopened`) and title, plus:

- **Edit:** opens the entry's editor in the [Study log](library.md#study-log)
  tab, showing the panel if hidden.
- **Undo:** deletes an entry the turn created, or reverts the turn's change to
  an existing one; the chip then reads `Undone`. Undo applies to the entry's
  latest change, so after later edits it reverts those instead.

The agent doesn't restate routine logs in prose. Asking it to "save this thread"
writes a few deduplicated entries and summarizes them.

### Edited files

When the agent edits files (`edit_file`, `write_file`), the answer ends with a
list labeled "Files the agent edited": one row per file, merging several edits
to the same file, with a pen (or new-file) icon, `Edited` / `Created` /
`Rewrote`, the file's ref chip (a single edit opens at its changed lines),
`+added −removed`, and:

- **Diff:** expands a line diff from before the first edit to after the last,
  with two lines of context, capped at half the screen's height and
  scrolling inside.
- **Undo:** undoes the file's edits newest first; the row then reads `Undone`.
  Undo is refused (shown under the row) when the file changed after the edit,
  including by the learner.

The tool list shows each call as `Edited <ref>` (or `Tried to edit` with the
error when it was refused).

### Thinking

Model reasoning renders inline where it occurred relative to paragraphs and
explorers.

- **Streaming:** muted "Thinking" shimmer over the last 3 lines on phones (4 on
  wider screens, top-faded) so the answer stays visible; tapping expands it.
  Before any reasoning or text arrives, a plain "Thinking…" indicator shows.
- **Completed:** collapses to `Thought for 14s` with a chevron; expanding
  renders the full reasoning Markdown with ref chips.
- **Visibility:** **Show thinking** in Settings (on by default across devices)
  toggles display without deleting stored reasoning.

### Explorers

Built explorers render inline where `render_explorer` was called: a bordered
card containing the title, sandboxed iframe (full column width, auto-sized to
content height with no internal scrolling), caption, and cited ref chips.
Explorers follow theme changes live without reloading and persist control state.

- While streaming, Claude Code reports bytes written (`Writing the explorer… 6
  KB`; 30–90 s is typical); other providers show `Thinking…`. Finished frames
  stay mounted without reloading when the turn ends.
- Failed or replaced attempts collapse to a single muted line (`“Seek time” had
  errors, so Corvus rebuilt it.`).
- Runtime errors or heights exceeding 2000px display a one-line error with an
  **Ask Corvus to fix it** button that pre-fills the composer. Frozen frames
  pause and offer **Run it anyway** and **Ask Corvus to fix it**.
- Explorer buttons (`corvus.ask`) can populate the composer but never auto-send.
- Off-screen explorers unload while preserving their height to prevent scroll
  jumps.
- Saved explorers show **Ask about this** (in chat, the Library dialog and
  Reader asides): it saves the controls' current positions at once, then puts
  an explorer chip in the composer (the Library dialog closes). The message
  starts `About explorer \`<id>\` (<title>):`, the sent bubble shows the chip,
  and the agent reads the explorer and its saved state with `read_explorer`, so
  it answers about what the learner sees at their current settings.
- Saved explorers citing a book passage show **Pin to book** and links to any
  existing pins (`Pinned under 01-disks.md`).

**Pin to book** (from a message or explorer) opens a dialog with a passage
selector (if multiple are cited), editable title, and **Pin**. Once pinned, it
offers **Open in Reader**.

When a turn saves a quiz or flashcard deck, the answer displays a link row
(`Take quiz` / `Study`) and the item immediately appears at the top of the
[Library](library.md).

## Notebook home

A new, unsaved chat in the Chat view opens on the notebook home, directly above
the composer:

```text
┌──────────────────────────────────────────────┐
│ [cover banner, title overlaid]             ⋯ │  only with a cover
│ Systems programming                        ⋯ │  plain title otherwise
│ 3 sources · Created Nov 20, 2026             │
│ Your notebook pairs System Programming in    │
│ Linux with your sysprog exercises. It covers │
│ file I/O, inodes and the statx() call…  More │
│ ┌──────────────────────────────────────────┐ │
│ │ ▢ Continue: Ch. 6 §9 The statx() Sys… ▬ › │ │
│ │ # 3 passages tagged #confused          › │ │
│ │ ✎ 2 open misconceptions · 1 exercise…  › │ │
│ │ ⑂ sysprog: 2 uncommitted · 3 commits…  › │ │
│ └──────────────────────────────────────────┘ │
│ (Quiz me on §9 …) (Explain my #confused …)   │
│ [composer]                                   │
└──────────────────────────────────────────────┘
```

1. **Cover banner** (only when one was uploaded): 120px tall on phones, 200px
   wider than 820px, with the title over a dark fade. No placeholder image or
   icon otherwise.
2. **Title and metadata:** the notebook name and `3 sources · Created …`.
3. **Overview:** the cached overview with key terms in bold. Below 820px it is
   clamped to 3 lines; tapping it or **More** expands it. While the first one is
   written it reads `Writing an overview…` (muted); a stale one stays visible
   while the new one is written. With no `complete()` provider it is left out.
4. **Pick-up rows** (up to 4, from `GET /api/notebooks/:id/home`), each one tap:
   **Continue** opens the Reader where you left off (with a small bar for
   sections opened), **tagged** opens the Reader with the Notes tab filtered to
   the tag, **study log** (open misconceptions and exercises in progress)
   opens the Study log tab, **repo** opens the source in the rail, and
   **review** opens Review.
   Rows are at least 44px tall.
5. **Suggestion chips:** prompts from the notebook's state first, then the
   source-kind prompts below, four in all; then the composer.

The `⋯` menu beside the title holds **Add cover…** / **Change cover…**,
**Remove cover**, **Refresh overview** and **Default model…**.

Once the first message is sent, the header stays as the top of the new thread
(without rows or chips) and scrolls away with it; saved chats opened later never
show it. On a phone (390px), the title, the 3-line overview and the first rows
fit on the first screen.

## Empty chat prompts

The source-kind prompts come from `features/chat/empty.logic.ts`, based on the
notebook's sources (beside the Reader they show under a heading instead of the
notebook home):

- **Repository or folder:** repo status, weekly work, code review, and quiz
  prompts.
- **Books (with or without uploads), no repo:** chapter walkthrough, reading
  quiz, tagged passages (or resume point if none tagged), and explorer prompts.
- **Uploads only:** summary, explanation, quiz, and flashcard prompts.
- **Repository + book:** mixes repo status/weekly prompts with book quiz and
  tagged passages/code review.
- **Reader companion:** prompts scoped to the currently open section.

If no sources exist, chips are replaced by a link to Sources. If no agent CLI is
installed, chips are hidden and the composer explains why.

## Composer

A bordered box at the bottom containing:

1. Removable chips above the input: an active `/` command chip, Reader passage
   chips (`Disks · p. 249 · ¶ bdddddd`, with optional quoted selection), and
   `@` / `#` tagged files, book sections, sources, annotation tags, or tools.
2. Text input (refocuses after a turn completes). Its placeholder fits one line
   on a phone and names what the chat is about (`Ask about your notebook…`,
   `Ask about this section…` beside the Reader, `Ask about this question…`
   beside Review, or a tailored hint while a `/` command chip is active). Focus
   lifts the box with a soft shadow rather than a ring.
3. Footer row with a `+` menu button, the **model chip**, and the send/stop
   button.

Each chat keeps its own typed text and chips, and so does a new chat (one on the
chat page, one beside the Reader), for the tab's life (`sessionStorage` key
`corvus-chat-drafts`, `apps/web/src/state/chatDrafts.ts`): switching chats or
reloading loses nothing. When the server refuses a question before storing it
(a turn already running, an unavailable model or provider, the server
unreachable), the question and its chips go back in the box of the chat it was
sent in, ahead of anything typed since, with a dismissible red line above the
box: "Not sent. <reason> Your question is back in the box below." No Failed
answer is shown for it. Sending again clears the line. Stop pressed in a new
chat before Corvus has created it works the same way ("You stopped it before
it was sent."), and the empty chat the create left on the server is deleted.
Stop pressed in an existing chat before the server has opened the turn (it is
still checking the provider and model) doesn't drop the request: the server
can't cancel a turn it hasn't registered yet, so the chat waits for it to open
and then cancels it, keeping the question with a Stopped answer (or puts the
question back if the server refuses it). After 10 seconds with no answer it
gives up and shows Stopped as before.

### Commands and tagging

Clicking the `+` button opens a menu with **Add source…**, **Sources ›**, and
(below a divider) **Commands ›**, **Tools ›**, **Files ›**, **Book sections ›**,
and **Tagged passages ›** scrollable submenus with sticky search inputs (shown
according to the notebook's sources and annotations). Picking any item from `+`
attaches it as a chip or runs its action without disturbing typed text.

Typing a trigger directly in the composer opens a keyboard-navigable listbox
(`↑`/`↓`, `Enter`/`Tab` to pick, `Esc` to dismiss) anchored above the box:

- **`/` slash commands** (at the start of the composer): grouped into **Study**
  (`/quiz`, `/flashcards`, `/explorer`, `/explain`, `/review`, `/summarize`,
  `/log`, `/weak`, `/pin`), **Tools** (`/search`, `/changes`, `/git`, `/marks`,
  `/progress`, `/edit`), and **Chat** (`/new`, `/model`, `/sources`, `/clear`),
  filtered to the current notebook's capabilities. Prompt commands attach as a
  removable chip (removed with `×` or `Backspace` on empty input) and expand to
  a clear prompt on send; typing `/quiz <topic>` directly also expands on send.
  Chat commands execute locally without sending a message.
- **`@` mentions** (files, book sections, sources, annotation tags, and Corvus
  tools): fuzzy-searchable across the notebook (with uncommitted git files
  boosted and optional category tabs or prefixes like `files:` and `tools:`).
  Picking an item from the toolbar or in an otherwise empty composer attaches it
  as a removable chip above the input; picking mid-sentence inserts its ref,
  tag, or tool name inline so the sentence reads naturally.
- **`#` tags**: autocompletes book annotation tags (e.g. `#confused`, `#key`)
  when the notebook has tagged passages.

The model chip shows the provider's brand mark (Claude, OpenAI, Gemini, Grok)
in place of its name, then the model, effort and fast-mode indicator (`✳ Opus
5.5 medium`), or a status/error message if unavailable. Clicking it opens a
popover with Provider (installed CLIs as pills with their marks, plus a list
of missing ones), Model (with notes), Effort, Fast mode, and **Make this
the notebook default**. Per-chat overrides persist on the thread without
changing the notebook default unless promoted.

On send, attached chips are formatted as ref, tag, or tool headers above the
prompt and cleared; the sent user bubble displays them back as chips alongside
clickable inline ref chips.

## Titles

New chats take their title from the first message (word-boundary truncated with
`…`). If the first turn saves a quiz or deck, the chat adopts that artifact's
title. Messages with Reader passage chips are titled `<Section>: <question>`.
