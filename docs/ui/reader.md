# Reader

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

Routes: `#/n/:id/read/:book`, `#/n/:id/read/:book/:chapter`, and
`#/n/:id/read/:book/:chapter/:section` (with optional `/b<id>` or `/Lx-y`).
Renders a book one section at a time (or a [whole chapter](#whole-chapter) on
one page) in the main pane with the [companion](#companion) on the right and
the book title in the top bar.

Source text is displayed as transcribed (never rewritten): system font at 17px,
1.65 line-height, 72ch measure, with hairline rules above `##` headings.

## Contents

Opened by selecting a chapter in the rail. Shows `<book title> · pp. 247–310`,
chapter heading, a primary **Start reading** or **Continue: <section>** button
beside the **By section / Whole chapter** toggle, opening chapter paragraphs
(without duplicate title/TOC lists; each block has its own
[paragraph actions](#paragraph-actions), page button, and tags), chapter asides,
and a numbered section list showing printed page ranges, checkmarks for visited
sections, and accent numbering for the last-read section. Footer metadata names
the book/author and, for PDF books, provides **Extract this chapter again from
the PDF** (opens [Book from a PDF](pdf.md)).

## Reading plan

Under the contents page's actions (and the whole chapter's), **Set a finish
date** opens a date field: **Finish this book by**, Save, Cancel. With a plan,
a box shows `Finish by Wed, Jan 20`, the pace (`23 of 40 sections left · 9
days · about 3 a day`, `about 1 every 6 days`, `last day`, or `The date has
passed`), today's share (`Today: 3 sections.`, `Today: 2 more (1 read).`,
`Today's reading is done.`, `Nothing to read today. Next section: Sat, Jan 2.`)
and links to the sections still to read today (up to five, in book order).
**Change** reopens the field, with **Remove plan**.

The plan paces the sections not opened yet across the days left, today and
the finish day included, so it adapts when a day is skipped or read ahead;
sections opened before the plan count as read. Today's target is fixed by what
was left when the day began on this device. With more days than sections it
spaces them out, one every few days, with nothing due on the days between. The
agent can set or remove a plan
(`set_reading_plan`) when the learner names a deadline, and sees today's share
in its digest. Daily review lists today's sections too (see
[Review](review.md)).

## Section view

Displays the chapter breadcrumb (link back to contents), section position and
printed pages (`Section 3 of 13 · pp. 253–259`), section title, ghost **Ask**,
**Quiz**, **Cards**, and **Recall** buttons, a `⋯` menu, section body, a quiet
**Recall this section** row after it, and previous/next navigation cards at the
bottom (stacked on phones).

- **Block markers (`<!-- b:7f3a2c -->`)** are stripped visually while attaching
  block IDs for deep links and actions.
- **Page breaks:** printed page markers stay out of body flow, and paragraphs
  split across printed pages render continuously.
- **Figures:** served from book assets on a white background (for line-art
  legibility in dark mode) with centered captions.
- **`⋯` menu** (omitted when inapplicable):
  - **Show/Hide N extraction notes** (or **N fixes**): reveals `"Check against page N of the
    PDF"` rows on flagged blocks to open the fix view. Under its editor,
    **Join with the block above** merges a paragraph the PDF broke in two
    into the block above it (not offered under a heading or a figure);
    **Keep them apart** undoes it before saving. With the notes shown, a
    block you fixed has a quiet `You fixed this block. Undo fix` row; undoing
    puts the extracted text back and reopens its flags. A section with fixes
    but no open notes offers **Show N fixes** instead. Closing the fix view
    (Escape, a click outside, ✕) over a typed fix asks **Discard your fix?**
    first.
  - **Whole chapter on one page:** switches to the [whole chapter](#whole-chapter),
    opening at the paragraph that was at the top.
  - **Warm-up questions:** asks for a [warm-up](#warm-up) on any section.
- **`#anchor` links** scroll within the section or navigate to the target
  section, looking in the current chapter first and then the rest of the book
  (a chapter-title anchor opens that chapter's contents page).

Above ~1080px, a sticky left outline lists all chapter sections, expanding the
active section's `##`/`###` headings and tracking scroll position. On phones, a
bottom bar shows previous, `3 / 13 · Contents`, and next.

## Warm-up

Guessing at a few questions before reading a passage, even wrongly, makes the
answers stick better when you read them (the pretesting or prequestion effect).
The first time a section is opened, a quiet row above the text offers **Warm
up** (the `⋯` menu offers **Warm-up questions** on any section):

- **Warm up** sends `Warm-up questions.` to the companion chat with the section
  attached. The agent reads the section and asks 2–3 questions on its central
  ideas, fair to guess at without having read it, with no answers or hints, and
  saves them with `record_warmup`. The row then says the questions are being
  written in the chat. Guesses go in the chat; the agent doesn't grade them yet.
- Once saved, the questions show above the text under **Read with these in
  mind** (collapsible), and after the text **Check my warm-up** sends
  `Warm-up review.` with the questions: the agent answers each with its
  paragraph, next to your guess from that chat, and ends on the answer furthest
  from your guess.
- The newest set per section is kept.
- In the whole-chapter Reader each section shows its saved questions above its
  text. A chapter with no section opened before and no warm-ups offers **Warm
  up the chapter** at the top (the `⋯` menu offers **Warm-up questions** any
  time): it sends `Chapter warm-up questions.` with every section attached, and
  the agent asks one question for each section with a central idea and saves
  each with `record_warmup`, so they show in both reading modes. After the last
  section, **Check my warm-up** sends every saved question, grouped under its
  section's title, as one `Warm-up review.`.

## Recall

**Recall** (or **Recall this section** under the text) hides the section body and
opens a panel above where it was: **What do you remember?**, a line asking for
the main ideas in your own words, and a writing box that takes focus.

- **Show the text / Hide the text** toggles the body. Once the text has been
  shown, the panel notes `You looked at the text; the check will say so.`
- **Check with Corvus** (or ⌘/Ctrl+Enter; disabled while empty) sends the attempt
  to the companion chat with the section attached: `Recall check.`, whether you
  looked back, your words as a quote, and a request to check them against the
  section. When the section introduces saved [key terms](#key-terms), the check
  names them (twelve at most, the ones muddled or missed last time first) and
  asks which you used correctly, muddled or left out. The agent answers with what you got right, the important ideas you
  left out, and anything wrong, each with block refs, then asks about the
  biggest gap. The panel closes and the text returns.
- **Close** puts the text back and keeps the draft. Drafts are kept per section
  in the browser (`localStorage`) until sent or emptied.
- Scroll position isn't saved while the text is hidden.

After checking, the agent records its verdict with `record_recall` (**solid**,
**partial** or **shaky**, whether you looked back, and the gaps in one line).
Each section then comes back on a simple schedule: shaky after a day, partial
after three, solid after seven, doubling with each solid recall in a row up to
60 days (a solid recall written while looking back counts as partial). A solid
recall made before the section was due only adds the time that passed, so
recalling a section again the same day (or through **Recall the chapter** right
after its sections) keeps its interval instead of doubling it.

- The chapter contents show a recalled section's last verdict and when it comes
  back (`Recalled in part · again in 3 days`), or **Recall due** once it is due.
- The **Recall this section** row says when a section is due again, and the
  panel shows last time's verdict and gaps (`Last time you recalled part of it.
  Missed: …`). The check then also tells the agent what you missed last time.
- Due sections also show in the Library's **Daily review** (see
  [Review](review.md)); opening one there brings you to the section with Recall
  already open, in whichever reading mode you use.

### Recall in the whole chapter

In the [whole chapter](#whole-chapter), each section title has a quiet
**Recall** button (**Recall due** once due) and each section ends with the same
**Recall this section** row. Recall there hides only that section's text and
opens the panel under its title; everything else works as above.

**Recall the chapter** (beside the reading-mode toggle, and in a row after the
last section) hides the whole chapter and asks you to write down everything you
remember of it, in any order. The panel says how many of the chapter's sections
you've recalled before and how many are due. **Check with Corvus** sends
`Chapter recall check.` with every section attached, the gaps saved from
earlier recalls of them, and the chapter's key terms. The agent answers section by section, then records a
recall for each section with ideas worth recalling (a section you left out
counts as shaky), so one sitting schedules the whole chapter. Drafts are kept
per chapter, and reading progress isn't saved while the chapter is hidden.

## Whole chapter

The **By section / Whole chapter** toggle (on the contents page and the chapter
page, and in a section's `⋯` menu) picks how chapters read. The choice is
per browser (`localStorage`), so a phone and a laptop can differ. The URLs stay
the same; in this mode a chapter or section URL opens the chapter page.

The chapter page shows the kicker and chapter heading, the toggle and a
chapter-wide `⋯` menu (extraction notes across the chapter; there is no
chapter-wide PDF page, since each paragraph has its own), the opening paragraphs and chapter asides, the numbered section list,
then every section in order. Each section opens under a rule with just its
title as a heading and a Recall button (number, pages, and the section's Ask,
Quiz, and Cards stay in the section view; see
[Recall in the whole chapter](#recall-in-the-whole-chapter)); its text, asides, tags, paragraph actions, and
fixes work as in the section view. The last section has room to reach the top
of the view.

- **Landing:** a block or line deep link lands on and flashes that block; a
  section URL opens at that section; a chapter URL resumes at the block read
  last (from either mode), else the top.
- **Outline and contents:** the sticky outline (wide panes) and the section list
  follow the section being read and scroll to a section when clicked, without
  changing the URL. `#anchor` links to other sections of the chapter scroll in
  place.
- **Phone bar:** previous and next scroll to the neighbouring section, and
  `2 / 13 · Contents` scrolls to the section list.
- **Progress:** reading a section records it with the block at the top, so
  section mode and other devices resume there; section scroll offsets are left
  alone.
- **Switching back** opens the section being read at the paragraph at the top,
  or the contents page from above the first section.

## Paragraph actions

Each block shows a floating toolbar at its top-right on pointer hover, touch
tap, or active text selection:

- **Ask:** opens the companion chat and attaches the passage (and any selected
  quote) as a composer chip without clearing existing draft text.
- **Tag / Highlight & tag:** opens an inline annotation editor below the block
  with quick pills (`#key`, `#confused`, `#revisit`, `#question`), custom tag
  input, Markdown note field, and Save/Cancel/Remove controls. Saving an empty
  annotation removes it. Cancel or Escape with unsaved changes asks
  **Discard your changes?** first. Changes left any other way (opening another
  paragraph's editor, leaving the section, reloading the tab) are kept for the
  tab's life: the paragraph shows an **Unsaved note · Resume** row that reopens
  the editor as it was.
- **Explore:** sends an interactive explorer request for the passage/selection
  to the companion chat.
- **Card:** sends "Make a flashcard from this passage." (or "…from the
  selected words…") with the passage to the companion chat. The agent writes
  one card (two or three when the passage holds separate ideas) and adds it with
  `add_flashcards` to your own deck for the book, "<book>: my cards", made on
  first use; the answer shows the card and links the deck, and Daily review
  brings it in as a new card.
- **Page button** (`p. 249` or `PDF`): opens the original PDF page dialog when a
  PDF page is available (otherwise displays printed page text only).
  A section that opens partway down a page takes that page from the files
  before it, so its first blocks have a page too. This is the only way to open
  a PDF page; there is no section- or chapter-wide one.

## Cards on a passage

A paragraph that any of the notebook's flashcards cites (by block, or by a line
range that starts in it) shows a quiet row under it: "2 cards · 1 due". It opens
into the cards, each with its deck, whether it is new, due or when it comes back,
and its front. **Show answer** turns it; a due or new card then takes Again /
Hard / Good / Easy, the same rating Daily review saves, and says when it comes
back. A card that isn't due yet shows its answer but can't be rated early. A card
citing several paragraphs shows under each. Works in the section, whole-chapter
and contents pages; the list refreshes with every rating, here or in Review.

The section list on a chapter's contents page (and the whole chapter's list)
adds each section's cards to its line: "2 cards · 1 due", in the accent colour
when any are due. On the contents page a line under the list says how much of the chapter has cards
("Flashcards cover 1 of 3 sections.", "No flashcards from this chapter yet.")
with **Make cards for the other 2** (or **for this chapter**), which asks Corvus
for one to three cards on each section with none, eight sections at a time,
with those sections attached; they land in the book's own deck. When every
section has a card the line says so and has no button.

## Key terms

A book keeps a list of key terms, each with a definition of a sentence or two
and the paragraph that introduces it. Corvus saves them when asked (**Find key
terms** below, or when the learner asks what a term means and agrees to keep
it). In the section, whole-chapter and contents pages the first use of each
saved term (whole words, case and accents aside, plurals included; the longer
term wins where two overlap) gets a dotted underline. Clicking it shows the
term and its definition, with **Where it's introduced** when that paragraph is
elsewhere; Escape or a click outside closes it.

Under the card line, a chapter's contents page says how many key terms the
chapter has ("3 key terms from this chapter.", "No key terms from this chapter
yet.") and lists them alphabetically: the term (opens its paragraph) with the
same **Missed last time**, **Muddled last time** or **Checking it stuck** mark
as the Terms tab, its definition, and a remove button. **Find key terms** (**Find more** once some
exist) asks Corvus for the chapter's terms with its sections attached, those
with no term yet first, eight at a time, and names the terms already saved.
**Test me on these N** sends the Terms tab's drill for just this chapter's terms
(shakiest first, at most 20), and **Make cards from these** asks for one card
per term in the book's own deck.

The study panel's **Terms** tab is the whole book's glossary: every key term,
grouped by chapter in book order with the chapter being read first (marked
**Reading**), alphabetical within a chapter. Each row shows the term, its
definition and the section that introduces it, and opens that paragraph. A
filter box matches the term or its definition, case and accents aside
(`2 of 14 key terms`). **Test me on these** (`Test me on this one`, or `Test me
on 20 of these` past twenty) sends the terms shown to the side chat as a drill:
Corvus paraphrases one definition at a time, the learner names the term, and at
the end Corvus lists the misses and offers cards for them. With no terms saved,
the tab offers **Find key terms in <chapter>** for the chapter being read.

Corvus remembers how each drill and recall check went per term (knew, muddled
or missed, with `record_term_results`). A term muddled or missed the last time
it was tested is shaky: its row carries **Muddled last time** or **Missed last
time**, its popover in the text adds `You muddled it when last tested.` (or
`You couldn’t name it…`, with `(2 of 3 times)` once it has slipped more than
once), and **Shaky only (N)** next to the count narrows the tab to those terms
(`2 of 14 key terms`). A drill asks the missed terms first, then the muddled,
then untested, then known ones, and marks the shaky ones so Corvus says whether
they have it now. A recall check names the section's shaky terms first, as
`seek time (muddled last time)`. Shaky terms also come back on
[Daily review](review.md) a day (missed) or three days (muddled) after that test.

Known once after slipping isn't proof a term has stuck. Such a term carries
**Checking it stuck** in the tab, its popover says `You knew it when last
tested, after slipping before. It comes back to check it stuck.`, and it comes
back on Daily review 7 days after it was known again, then 21 days after the
next time. Known three times in a row, it counts as settled and the label goes.
A muddle or miss along the way starts it over. Drills ask these terms after the
shaky ones and before the untested ones.

The agent sees the glossary too: `book_toc` counts each chapter's terms and,
for one chapter, lists them with refs and definitions in section order, and
the notebook digest says how many a book has. It uses the saved terms when it
explains, quizzes or makes cards on that chapter, and recall checks name the
terms the hidden text introduces (see [Recall](#recall)).

## Tags and notes

Annotated blocks have an amber left margin rule; quoted text is highlighted and
underlined. Below the block, each mark shows amber `#tag` chips, quoted words,
an optional `"passage changed"` stale badge, and the note. Clicking opens the
inline editor. Annotations are stored in Corvus's database and sync across
devices.

## Companion

Beside the Reader (and [Review](review.md#companion)), the right panel renders
the companion with five tabs (toggle tooltip: `"Study panel"`):

- **Chat:** embeds the notebook's active chat with a thread selector, **+** new
  chat button, and **Expand** (moves the thread to the full Chat view). Book
  refs open directly in the Reader beside it. Thread selection follows
  `companion.logic.ts`: inherits the last open Chat view thread unless a thread
  was explicitly chosen or started inside the companion. The composer avoids
  stealing focus when the panel opens.
- **Notes:** lists all annotations for this book in block order with tag filter
  pills (`All 3`, `#confused 1`). Clicking an entry navigates to and highlights
  the block in the Reader. **Copy as Markdown** and **Download .md** above the
  list export the book's notes, key terms and recall gaps chapter by chapter
  (only the notes with the picked tag while one is picked); they show with an
  empty list too when the book has key terms or recalls.
- **Terms:** the book's [key terms](#key-terms) as a glossary (see below).
- **Study log:** the notebook's [study log](library.md#study-log).
- **Library:** embeds the [Library](library.md).

Below 1100px, the companion opens as an overlay drawer without losing scroll
position.

## Asides

Corvus-added asides appear beneath their anchor block (never inside source
prose).

- **Collapsed:** accent left rule, chevron, `Corvus` label, and title. `update`
  asides use an amber rule and `"newer than the book"` badge; modified source
  blocks trigger a `"passage changed"` badge. Section asides sit under the
  title, chapter asides on Contents, and orphaned asides at the top of their
  section.
- **Expanded:** Markdown note, stale warning if applicable, external links,
  optional mounted explorer, and footer links (**Open the chat** and **Remove**,
  which leaves any mounted explorer in the Library). Book refs inside aside
  notes open the citation sheet. Open state persists while navigating sections
  and resets on reload; newly pinned asides auto-open when navigated to.

## Explorers

Mounted aside explorers use the same sandboxed `ExplorerFrame` as
[Chat](chat.md#explorers), sharing saved control state with chat and following
theme changes live, and offer **Ask about this**, which opens the companion chat
with an explorer chip. They load lazily when the aside opens. When the Reader pane
is 1400px or wider, an aside with an explorer expands into the right margin up
to 1120px total while prose keeps its measure.

## Citations and progress

- **Citation sheet:** non-book refs clicked in the Reader open a slide-over
  sheet (right drawer on desktop, 85%-height bottom sheet on mobile) with the
  file viewer and **Open in sidebar**. Book refs from anywhere navigate the
  Reader to the target block and briefly highlight it.
- **Reading progress:** last section, visited sections, and per-section scroll
  positions sync via SQLite across devices. Deep links to a block or line range
  override saved scroll position.
