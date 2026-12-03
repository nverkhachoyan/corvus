# Reader

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

`#/n/:id/read/:book/:chapter`, `#/n/:id/read/:book/:chapter/:section`,
optionally ending in a block (`/b7f3a2c`) or lines (`/L12-40`): a book Corvus
keeps, read one section at a time in the main pane, with the
[companion](#companion) beside it. `:section` is the
section's slug (`disks-and-disk-partitions`); `#/n/:id/read/:book` opens the
first chapter. The top bar reads the book's title. The text is the
transcription, never rewritten. Type: the system font at 17px, 1.65 line
height, a 72-character measure, `##` headings with a hairline above.

## Contents

Opened by a chapter's row in the rail. `<book title> · pp. 247–310`, then
the chapter number on a small line above its title, a primary **Start
reading** or **Continue: <section>** button, the book's own opening
paragraphs (the chapter's front matter without its title and contents
list; a paragraph the printed page split reads as one), any chapter asides, then the sections as a numbered list, each with
its printed pages, a check mark once opened, and the last one read numbered
in the accent colour. A muted line names the book and author and says that
anything Corvus adds is marked Corvus. Under it, for a book added from a PDF,
a quiet underlined line, **Extract this chapter again from the PDF**, opens
a re-extract on the [Book from a PDF](pdf.md) page with the chapter's PDF
pages filled in.

## A section

The chapter as `Chapter 6 · Overview of Filesystems and Files` (a link back
to the contents), `Section 3 of 13 · pp. 253–259`, the section's heading as
the page title, ghost **Ask**, **Quiz** and **Cards** buttons (Ask hands the
section to the side chat as a chip) and a `⋯` menu, the text, and previous
and next as two bordered cards (one column on a phone); before the first
section, the previous card is the chapter's contents, under its title.

- **Block markers** (`<!-- b:7f3a2c -->`) are hidden; each block carries
  its id, so a link can land on it.
- **Printed page numbers** stay out of the text; a paragraph's actions show
  the page it starts on. Where a page turn splits a paragraph mid-sentence,
  the two halves read as one.
- **Figures** load from the book's assets, on white so line art reads in
  dark mode, with the caption centred under them.
- **`⋯` (More section actions)**, after Ask, Quiz and Cards, holds the
  section's checks against the PDF; it's left out when there are none:
  - **Show 2 extraction notes** (Hide, once shown), when the section has open
    flags: each flagged block shows one quiet row, "Check against page N of
    the PDF", which opens the fix view.
  - **View PDF page**, when the section names a PDF page, opens a dialog
    titled "PDF page N" with that page of the original PDF, rendered the
    first time it is asked for.
- **`#anchor` links** scroll within the section or open the section that
  holds the anchor.

Wider than about 1080px, the chapter's sections sit in a sticky column left
of the text, which stays centred in the pane: the chapter number and title
(a link to the contents), then the sections numbered, the current one on the
accent tint and opened to its `##` and `###` headings on a thin line, the
one being read marked as you scroll. On a phone a bar at the foot holds
previous, `3 / 13 · Contents` and next.

## Paragraph actions

Every paragraph (block) has a small toolbar just above its top right corner:
shown on the one under the pointer, on the one tapped on a touch screen, and
on the one holding a text selection. It reads **Ask**, **Tag** (**Highlight
& tag** with words selected), **Explore** and, when the block has a PDF page,
a page button: the printed page it starts on (`p. 249`), or **PDF** in a book
without page numbers. With page numbers but no PDF page, the page shows as
quiet text instead.

- **Ask** opens the side chat (the sheet on a phone) and puts the passage in
  the composer as a chip, `Disks · p. 249 · ¶ bdddddd`, with the selected
  words under it in quotes. What you typed stays.
- **Explore** sends "Build an interactive explorer for this passage" (or
  for the selected words) to the side chat with the same chip.
- **Tag** opens an editor right under the paragraph: one-tap `#key`,
  `#confused`, `#revisit` and `#question`, a typed tag (Enter adds it), a
  short Markdown note, and **Cancel** and **Save** (**Remove** on an
  existing mark). Saving with no tag and no note removes the mark.
- The page button opens the PDF page dialog.

## Your tags and notes

A paragraph you marked has a thin amber rule in the left margin; words a mark
was made on are softly lit and underlined. Under the paragraph, each mark is
one quiet row of amber `#tag` chips (or `note`), the quoted words in italics
and "passage changed" when the paragraph changed since; its note follows,
indented on a thin rule. Pressing the row opens the editor on that mark.
Marks are yours, stored in Corvus (never in the book), the same on every
device.

## Companion

Beside the Reader (and [Review](review.md#companion)) the right panel is the
companion, headed by three tabs (the toggle reads "Study panel"):

- **Chat**: one chat that follows you. A select above it picks which chat
  (**New chat** first), **+** starts a new one, and **Expand** (once there is
  a thread; an icon button with its name in the tooltip) opens it in the Chat
  view. Book refs in its answers open in the Reader beside it. Which chat
  shows follows one rule (`companion.logic.ts`): the last chat you had open in
  the Chat view (a new, unsaved one carries over as a new chat), unless you
  picked or started one in the panel since. Leaving the Chat view for the
  Reader or Review (a book ref, a quiz card, a chapter row, the palette) shows
  that chat on the Chat tab; Expand hands it to the Chat view, whose panel is
  the Library alone, and the next Reader or Review visit gets it back. A chat
  picked or started here stays while you move between sections, chapters and
  Review, until the Chat view opens again. The composer doesn't take focus
  when the panel appears, only after a turn ends, so the page's own keys keep
  working.
- **Notes**: your marks on this book in book order. Pills filter by tag
  (`All 3`, `#confused 1`); each entry shows its section, the quoted words,
  its tags and "passage changed" when stale, then its note. Pressing one
  opens its paragraph in the Reader and tints it.
- **Library**: the [Library](library.md).

Hiding and showing it works like the Library panel; below 1100px it is a
drawer over the page, which keeps the Reader's place.

## Asides

Corvus's additions hang under the block they belong to, never inside the
author's text. Collapsed, an aside is one quiet row: a thin accent rule on
the left, a chevron, a small **Corvus** label in the accent colour and the
title. An `update` aside (newer than the book) has an amber rule and label and a
"newer than the book" tag; one whose passage changed since it was written
has a "passage changed" tag. A section aside sits under the page title; a
chapter aside on the contents page; an aside whose block is gone, at the top
of its section.

Opened (the rule turns solid, the row sits on the surface colour): the note,
a warning line if the passage changed, its outside sources as links, then
the built explorer it mounts, if any. Under them, a quiet row: **Open the
chat** (when it was pinned from one) and **Remove**, which asks first; an
explorer it mounted stays in the Library. Book refs in the note open the
citation sheet. Asides start collapsed; one opened stays open while you move
between sections, and a reload closes them. One just pinned from chat opens
when you follow it to the Reader.

## Explorers

An aside's explorer is the same sandboxed frame as in [chat](chat.md#explorers):
its title, the explorer as tall as its content, the caption and its cited
refs. It follows a theme switch and keeps its control positions, saved to the
explorer, so the chat and the Reader start from the same state. It loads when
the aside opens; if it can't, one line says so and the note still reads. On a
Reader pane 1400px or wider, an aside with an explorer runs into the empty
column right of the text, up to 1120px in all, while its words keep the
measure.

## Citations

A **citation** opens a sheet over the page, from the right on a laptop and
from the bottom on a phone (85% of the height), titled "Cited source", with
the file viewer and an **Open in sidebar** button that moves it to the rail.
A ref to a book section from anywhere (a chat answer, search, the palette)
opens the Reader at that section, scrolls the cited block to the middle and
tints it briefly.

## Progress

Corvus remembers, per book chapter, the last section read, the scroll
position of each section, and which were opened, the same on every device; a
section reopens where you left it (a link to a block or lines wins).
