# Roadmap

Open milestones live in their own folder under `docs/` and are deleted once
done, with lasting changes folded into [design.md](design.md) and
[ui.md](ui.md). Unscheduled ideas live in [parking-lot.md](parking-lot.md).

## Current focus: Less friction between reading, asking and reviewing

One place for chat, one choice of agent, and a notebook that opens on your
next step.

- [ ] **M20: Notebook home** ([plan](m20-notebook-home/plan.md)): a new chat
      opens on the notebook's title, an optional cover, an overview the agent
      writes once and keeps, and pick-up rows from your reading, tags, repo and
      reviews.

The PDF-to-study loop (a PDF in, a clean book out, read with a chat beside
you, tagged, with explorers pinned onto it) was delivered by milestones
14–17.

---

## Shipped foundation (Milestones 0–19, 21–25)

- **Core platform (M0–M6, M8):** Node + SQLite (`node:sqlite` + FTS5 trigram)
  server, local git/folder/uploaded-file sources, incremental chokidar
  indexing, harness providers (Claude Code, Codex, Gemini, Grok) over
  `corvus mcp`, quizzes and flashcards with provenance, TanStack Router +
  React 19 web UI, and multi-notebook workspaces.
- **Books, PDFs & Built Explorers (M7, M9–M13):** Markdown book sources with
  stable block IDs (`#b<id>`), the Reader, `tools/pdf-extract/` (pypdfium2 +
  Heron ONNX), web PDF upload + background extraction, and sandboxed
  agent-built interactive explorers (`render_explorer` + `/kit/`).
- **Clean PDF ingest (M14):** rendered font sizes, human chapter titles,
  sidebar callouts, dictionary hyphenation, a fail-fast agent pass with image
  `complete()` on Gemini and Grok, one-write book creation, a fast-path PDF
  upload, and on-demand PDF page peeks in the Reader. Checked on _System
  Programming in Linux_ (964 pages): chapter 2 splits into its sections, the
  page-4 sidebar is prose, and open flags fell from 87 to 28.
- **Unified explorers and asides (M15):** the hand-coded Chapter 6 explorer
  catalog is gone. Built explorers pin onto any book block as asides (from a
  chat answer, an explorer card, the Library or the `pin_aside` tool), run in
  the Reader in the same sandboxed frame with their saved state, and are
  listed, unpinned and deleted in the Library.
- **Active Reader (M16):** the Reader's study panel (a chat beside the book,
  your notes by tag, the Library), a toolbar on every paragraph and selection
  (Ask, Tag, Explore, PDF page), passages as chips in the composer, tags and
  notes on blocks with quoted words lit, and reading progress kept in SQLite
  so every device resumes in the same place.
- **Book-native agent (M17):** `book_toc` and `list_annotations` tools, a
  few-line book digest with where the learner last read and what they tagged,
  the Reader's place sent with side-chat turns, prompts and instructions that
  fit the notebook's mix of books, documents and repositories, and contents
  lists kept out of search. Checked live with Grok on _System Programming in
  Linux_: it named the open section unprompted, quizzed the three `confused`
  paragraphs through `list_annotations`, and built and pinned an explorer.
- **One chat that follows you (M18):** the rail holds only sources, with
  chats one step away in the top bar's switcher, the palette and the
  companion's select; the companion (Chat, Notes, Library) sits beside the
  Reader and Review, keeps the thread you were in in the Chat view unless you
  picked one beside the page, and Expands it back into the centre; Review's
  side chat sends the question or card on screen with each turn, and a phone
  opens it from Review's own header.
- **Default models and settings (M19):** one choice of agent (provider, model,
  effort, fast mode) resolved the same way on the web app and the server: the
  chat's own, the notebook's default, the global default, then the first
  installed provider. A Settings dialog behind the rail's gear holds the
  global default and the theme; a notebook's `⋯` sets its own; the composer's
  chip changes only its chat, with "Make this the notebook default" to make it
  stick. The fix view's Ask the agent and the PDF agent pass follow it, and
  the old per-browser pick moved into the global default once.
- **shadcn/ui (Base UI) & AI Elements (M21–M24):** Tailwind CSS v4
  (`@tailwindcss/vite`), shadcn/ui (`base-nova` on `@base-ui/react`) bridged
  onto Corvus's `tokens.css` variables (light, dark, and system), core
  overlays/menus/dialogs/forms/tabs/progress migrated to `src/components/ui/`,
  and AI Elements (`Conversation`, `Message`, `PromptInput`, `Suggestions`,
  `Tool`, `Shimmer`) in `src/components/ai-elements/` powering the chat
  surface while keeping `ui/Markdown.tsx` and sandboxed `ExplorerFrame`s
  intact.
- **Visible reasoning (M25):** the model's reasoning streams as `thinking`
  events (Claude Code with `--thinking-display summarized`, Grok and Gemini
  over ACP, Codex's reasoning summaries) into a short Thinking block placed
  where it thought, collapsing to `Thought for 14s`. It is stored as merged
  segments capped at 20 KB, and can be hidden with **Show thinking** in
  Settings. Tool rows show their durations, the summary shows the turn's
  total, and a failed or stopped turn marks the running tool and names it.
  Recorded against real Claude Code and Grok turns; Codex and Gemini follow
  their protocols, unchecked.
