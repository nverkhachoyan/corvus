# Reader

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

`#/n/:id/read/:book/:chapter`, `#/n/:id/read/:book/:chapter/:section`,
optionally ending in a block (`/b7f3a2c`) or lines (`/L12-40`): a book Corvus
keeps, read one section at a time in the main pane with no panel beside it. `:section` is the
section's slug (`disks-and-disk-partitions`); `#/n/:id/read/:book` opens the
first chapter. The top bar reads the book's title. The text is the
transcription, never rewritten. Type: the system font at 17px, 1.65 line
height, a 72-character measure, `##` headings with a hairline above.

## Contents

Opened by a chapter's row in the rail. `<book title> · pp. 247–310`, then
the chapter number on a small line above its title, a primary **Start
reading** or **Continue: <section>** button, the book's own opening
paragraphs (the chapter's front matter without its title and contents
list), any chapter asides, then the sections as a numbered list, each with
its printed pages, a check mark once opened, and the last one read numbered
in the accent colour. A muted line names the book and author and says that
anything Corvus adds is marked Corvus. Under it, for a book added from a PDF,
a quiet underlined line, **Extract this chapter again from the PDF**, opens
a re-extract on the [Book from a PDF](pdf.md) page with the chapter's PDF
pages filled in.

## A section

The chapter's title (a link back to the contents), `Section 3 of 13 · pp.
253–259`, the section's heading as the page title, ghost **Ask**, **Quiz**
and **Cards** buttons (Ask puts the section's ref in the composer), the text,
and previous and next as two bordered cards (one column on a phone).

- **Block markers** (`<!-- b:7f3a2c -->`) are hidden; each block carries
  its id, so a link can land on it.
- **Printed page numbers** sit in the left margin as a quiet `p. 249` when
  the page is wide enough, and on a line of their own on a phone. Where a
  page turn splits a paragraph mid-sentence, the two halves read as one and
  the number sits beside the line where the page turns (in the line, as a
  small tag, on a phone).
- **Figures** load from the book's assets, on white so line art reads in
  dark mode, with the caption centred under them.
- **Extraction notes** stay hidden. When the section has open flags, a ghost
  button reads "2 extraction notes"; pressed, each flagged block shows one
  quiet row, "Check against page N of the PDF", which opens the fix view.
- **View PDF page**, in the section header when the section names a PDF page
  and under a block that has one, opens a dialog titled "PDF page N" with
  that page of the original PDF, rendered the first time it is asked for.
- **`#anchor` links** scroll within the section or open the section that
  holds the anchor.

Wider than about 1080px, the chapter's sections sit in a sticky column left
of the text, which stays centred in the pane: the chapter number and title
(a link to the contents), then the sections numbered, the current one on the
accent tint and opened to its `##` and `###` headings on a thin line, the
one being read marked as you scroll. On a phone a bar at the foot holds
previous, `3 / 13 · Contents` and next.

## Asides

Corvus's additions hang under the block they belong to, never inside the
author's text. Collapsed, an aside is one quiet row: a thin accent rule on
the left, a chevron, a small uppercase **CORVUS** label and the title. An
`update` aside (newer than the book) has an amber rule and label and a
"newer than the book" tag; one whose passage changed since it was written
has a "passage changed" tag. A section aside sits under the page title; a
chapter aside on the contents page; an aside whose block is gone, at the top
of its section.

Opened (the rule turns solid, the row sits on the surface colour): the note,
a warning line if the passage changed, its outside sources as links, then
the explorer, if it has one, with one sentence saying what to do above it.
Book refs in the note open the citation sheet. Asides start collapsed; one
opened stays open while you move between sections, and a reload closes them.

## Explorers

An aside's explorer runs in place, starting from the aside's preset (the passage's values; the
controls still move): a bordered box on the surface colour with its
controls (labelled choices of pressed buttons, Back and Next for
walkthroughs, sliders, plain checkboxes), its diagram, a caption on a soft
fill that says what it shows now and a muted note on where its numbers come
from. It loads when the aside opens, with a "Loading the explorer…" line
first; if it fails, or the catalog has no explorer of that name, one danger
line replaces it and the aside's text still reads. Explorers lay out by
their own width (container queries), so a rail or panel beside the Reader
stacks them like a phone does; the 3D disk stacks its view above its
controls whenever it has less than 880px. On a Reader pane 1400px or wider,
an aside with an explorer runs into the empty column right of the text, up
to 1120px in all, while its words keep the measure. Controls are 40px tall on
touch. Their state isn't saved.

## Citations

A **citation** opens a sheet over the page, from the right on a laptop and
from the bottom on a phone (85% of the height), titled "Cited source", with
the file viewer and an **Open in sidebar** button that moves it to the rail.
A ref to a book section from anywhere (a chat answer, search, the palette)
opens the Reader at that section, scrolls the cited block to the middle and
tints it briefly.

## Progress

The browser remembers, per book chapter, the last section read, the scroll
position of each section, and which were opened; a section reopens where you
left it.
