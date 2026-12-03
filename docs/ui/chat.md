# Chat

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

## Messages

Messages sit in a single column (max ~760px). User messages sit on the right
in a soft-primary bubble with hover Copy and Edit-in-composer actions.

Assistant answers sit on the canvas, not in a card, and render Markdown
(tables, lists, syntax-highlighted code blocks with the language named in
plain case, as written when Corvus doesn't know it, or no tag when there is
none, and one-click Copy). Every `source:path#Lx-y` ref becomes a tinted mono
chip (no icon; inline code is a plain soft fill, so the two never look alike)
that previews the cited lines on hover and opens them in the rail on click. A
bare `#L43` or `#L27-47` after a full ref is read as that file's lines and
gets a chip too. A book paragraph's ref (`source:ch06/…md#b4cbbea`) becomes a
sans chip named by its section and printed page (`The statx() System Call ·
p. 281`) that previews the paragraph itself on hover and opens the Reader at
it on click; a bare `#b4cbbea` after a book ref is read as a paragraph of that
section.

Hovering an assistant message reveals Copy, Quiz on cited refs, **Pin** (when
it cites a book passage) and Regenerate actions, followed by the name of the model that produced it
(`Opus 5.5 · high`); on touch screens that row is always shown, muted.

Tool calls show as one row each, in words with an icon: a verb, what it acted
on and what came back (`Searched “statx birth time” · 5 hits`, `Read The
statx() System Call · p. 279`, `Saved a quiz “Chapter 6” · 8 questions`), and
on the right, muted, how long it took once that's over half a second (`1.2s`).
Expanding a row shows the tool's result, with its refs as chips and search
matches marked; quizzes, cards and explorers show it only when they failed,
and tools Corvus doesn't know show their name and parameters. Once the answer
arrives they collapse into one summary line (`Searched 2 · read 5 · saved a
quiz · 18s`, ending with the turn's total, and `· 1 failed` in the danger
colour). A failed turn ends with one line, `Failed: <reason>`, in the danger
colour (`Stopped` when interrupted). If a tool was still running, its row
says Failed or Stopped instead of spinning, and the line names it (`Failed
during Read The statx() System Call: <reason>`).

### Thinking

The model's reasoning (Claude's summary of it, Grok's thoughts) sits in the
answer where the model thought, between paragraphs and explorers, so a turn
that thinks, searches, thinks again and answers shows two Thinking blocks and
one tool summary above them.

- **While it streams:** a muted "Thinking" label with a slow shimmer over the
  reasoning's last few lines in smaller, muted text (three on a phone, four
  on a wider screen, faded at the top), so it never pushes the answer off the
  screen. Tapping it shows the rest. Until any reasoning or text arrives the
  answer shows "Thinking…" as before.
- **Once over:** one muted line, `Thought for 14s`, with a chevron. Expanding
  it shows the whole reasoning as Markdown, with refs as chips.
- **Show thinking** in Settings (on by default, for every device) hides the
  blocks everywhere. They are still stored, so turning it back on shows past
  turns too.

### Explorers

When the agent builds an explorer, it sits in the answer where the agent
called it, between paragraphs: a bordered card with the title, the
explorer itself (as wide as the column and exactly as tall as its content,
never scrolling on its own: a wheel or a swipe over it scrolls the chat), the
caption, and the cited refs as chips. Plain HTML inside
it looks like Corvus in both themes, and it follows a theme switch without
reloading. Controls inside keep their positions across a reload.

- While the model writes the explorer, the answer shows "Writing the
  explorer…" and how much it has written ("… 6 KB"; 30–90 s is normal). A
  provider that can't report progress shows "Thinking…". When the turn ends
  the explorer stays as it is: the frame doesn't reload.
- A first attempt that failed, or one the agent revised, collapses to one
  muted line ("“Seek time” had errors, so Corvus rebuilt it."). A broken frame
  is never shown next to a working one.
- An explorer that errors on a later visit shows the error in one line and an
  **Ask Corvus to fix it** button, which puts a request in the composer. One
  taller than 2000px is cut off there and says so the same way.
- An explorer that froze the page doesn't start again on its own: it shows
  **Run it anyway** and **Ask Corvus to fix it**.
- A button inside an explorer can put a follow-up question in the composer;
  it is never sent without the learner tapping send.
- Explorers far from the viewport are unloaded and keep their height, so the
  scroll doesn't jump.
- A saved explorer that cites a book passage has a quiet **Pin to book** link
  under its cites, and a "Pinned under 01-disks.md" link for each place it is
  pinned, which opens that passage in the Reader with the aside open.

**Pin to book** (from an answer or an explorer) opens a small dialog: the
cited passage (a choice when it cites several), an editable title (the
explorer's, or the answer's opening sentence), then **Pin**. Once pinned it
says where and offers **Open in Reader**. The answer's text, or the
explorer's caption, becomes the aside's note.

When a turn saves a quiz or deck, the answer shows a link row to it (kind
icon, title, "Take quiz" or "Study"), and it appears at the top of the
[Library](library.md) straight away.

## Empty chat

An empty chat shows a heading and four suggested prompts as plain chips, chosen
from what the notebook holds (`features/chat/empty.logic.ts`):

- **A repository or folder:** "Ask about your repo, notes, or latest work."
  with "Where am I?", "What did I do this week?", "Review my latest code" and
  "Quiz me on this week's work".
- **Books (and uploads), no repository:** "Ask about your book, your tagged
  passages, or ask for an explorer." with "Walk me through Chapter 1", "Quiz me
  on what I've read so far", "Review my tagged passages" (once anything is
  tagged; before that, "Where did I leave off?") and "Build an interactive
  explorer for a hard concept". No code wording.
- **Uploads only:** "Ask about your documents." with summary, explanation,
  quiz and flashcard prompts.
- **A repository and a book:** the repository's first two prompts, then the
  book's quiz, then tagged passages or latest code.
- **Beside the Reader:** "Ask about what you're reading." with prompts about
  the open section.

With no sources yet, the chips give way to one line
linking to Sources; with no agent CLI installed they are hidden, and the
composer says why.

## Composer

The composer is one bordered box at the bottom: passages handed over from the
Reader as removable chips above the text area (`Disks · p. 249 · ¶ bdddddd`,
with any selected words quoted under it), the text area, then one line
with a single **model chip** and a round send button that becomes stop while
a turn runs. The chip reads `Opus 5.5`, plus the effort and a bolt for fast
mode when set, and the provider's name when more than one is installed; in
its place a muted "Checking providers…" or "No agent CLI installed", or the
server error in the danger colour.

The chip opens one popover: Provider (installed ones only, with a muted "Not
installed: …" line), Model (with each model's note), Effort (Auto or a level)
and a Fast mode switch. A new chat starts on the notebook's default (its own,
else the global one from Settings, else the first installed provider), and
the chip changes only the chat it's in, which keeps its choice. When the
notebook has its own default, a muted line says so ("Notebook default: Grok
CLI · Grok 4.7"). A quiet last item, **Make this the notebook default**, makes
the current choice stick for new chats in this notebook; it reads "This is the
notebook default" when it already is. The text area takes focus again when a
turn ends. Sending puts each passage's ref and quote before the question and
clears the chips; the sent bubble reads them back as passage chips (with the
quote beside each) above the question.

## Titles

A new chat is titled from its first message (cut on a word boundary with
`…`); if that first turn saves a quiz or deck, the chat takes its title. A
message that hands over Reader passages is titled by the first passage's
section and the question, `Disks: Why sectors?`, not by the passages' refs.
