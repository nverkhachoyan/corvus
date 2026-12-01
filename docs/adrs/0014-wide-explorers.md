# ADR-0014: Wide explorers use the space beside the text

**Status:** Accepted

**Date:** 2026-11-30

## Context

[ADR-0012](0012-explorers-in-the-reader.md) renders explorers inline,
"within the text measure as on the companion site". The Reader now shows the
chapter's sections in a column left of the text and keeps the text centred in
the pane, so on a wide screen the column right of the text is empty. Inside
the 72-character measure (about 620px for an explorer in an aside), the 3D
disk explorer got about 300px beside its controls and was barely usable.

## Decision

- **Explorers still lay out by their own width.** One whose diagram needs
  room stacks it full width above its controls when it has less than that
  room; the disk geometry explorer does this below 880px.
- **On a wide pane, an aside with an explorer runs into the empty column
  right of the text.** From a 1400px-wide Reader pane, the aside grows by
  that column less a 48px gutter, up to 1120px wide in all. The width comes
  from CSS alone: the pane width, the measure and the left column.
- **Words keep the measure.** The aside's note, sources and sentence stay at
  the text's width; only the explorer takes the extra.
- Narrower panes, phones and the contents page are unchanged: explorers stay
  within the measure.

This supersedes ADR-0012's "within the text measure" for wide panes. The rest
of ADR-0012 stands.

## Consequences

- On a large screen, the disk explorer sits beside its controls again with a
  usable 3D view; on a laptop or phone it stacks.
- An explorer can't assume its width matches the text's. It must lay out by
  container queries, which ADR-0012 already requires.
- Only asides with explorers break out. Wide figures or tables in the book
  stay within the measure until they need otherwise.
