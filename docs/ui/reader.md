# Reader

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

`#/n/:id/read/:guide`, `#/n/:id/read/:guide/:section`, optionally `/L12-20`
([ADR-0008](../adrs/0008-guides-corvus-keeps.md)): a guide read as a book, in
the main pane with no panel beside it. The top bar reads the guide's title.
Type follows the site the guide came from: the system font at 17px, 1.65 line
height, a 72-character measure, `##` headings with a hairline above.

## Contents

Opened by the guide's row in the rail: `Guide · book pp. 247–310`, the title,
the summary, a primary **Start reading** or **Continue: <section>** button, a
ghost "The book's chapter" button (opens the citation sheet), then the
sections as a numbered list, each with its page range and draft or reviewed,
a check mark once opened, and the last one read numbered in the accent
colour. A muted note says it's a rewrite kept by Corvus and where it was
first published.

## A section

The guide's title (a link back to the contents), `Section 4 of 12 · book pp.
253–257`, the title, its question as a lead line, a "You will be able to" box,
ghost **Ask**, **Quiz** and **Cards** buttons (Ask puts the section's ref in
the composer), the text with the guide's blocks (see
[the file viewer](file.md#markdown-preview-and-guide-blocks)), a Sources list
(the book's pages with "Open the chapter", then each outside source as a link
with what it was used for), and previous and next as two bordered cards (one
column on a phone).

Wider than about 1080px, an "On this page" list of the section's headings sits
beside the text, sticky. On a phone a bar at the foot holds previous,
`4 / 12 · Contents` and next.

## Explorers

An `explorer` block ([ADR-0012](../adrs/0012-explorers-in-the-reader.md))
runs in place, inside the text measure: a bordered box on the surface colour
with its controls (labelled choices of pressed buttons, Back and Next for
walkthroughs, sliders, plain checkboxes), its diagram, a caption on a soft
fill that says what it shows now (tinted when the news is good or bad) and a
muted note on where its numbers come from. It loads when the section does,
with a "Loading the explorer…" line first; if it fails, one danger line
replaces it and the section still reads. Explorers lay out by their own
width (container queries), so a rail or panel beside the Reader stacks them
like a phone does; controls are 40px tall on touch. Their state isn't saved.

## Citations

A **book citation** opens a sheet over the page, from the right on a laptop
and from the bottom on a phone (85% of the height), titled "Cited source",
with the file viewer and an **Open in sidebar** button that moves it to the
rail. A link to another section opens it. A ref to a guide section from
anywhere (a chat answer, search, the palette) opens the Reader at that
section, scrolls the cited block to the middle and tints it briefly.

## Progress

The browser remembers each guide's last section, the scroll position of each
section, and which were opened; a section reopens where you left it.
