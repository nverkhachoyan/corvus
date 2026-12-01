# ADR-0012: Explorers run in the Reader

**Status:** Accepted; the `::explorer` directive superseded by [ADR-0013](0013-books-and-asides.md), where asides mount explorers; "within the text measure" superseded on wide panes by [ADR-0014](0014-wide-explorers.md); "explorers are part of the web app" superseded in part by [ADR-0015](0015-built-explorers-in-chat.md) (proposed), where the agent also builds explorers in chat

**Date:** 2026-11-29

## Context

ADR-0008 brought chapter 6 into Corvus as a guide, but its interactive
explorers (the 3D disk, the partition planner, the inode pointer walk, the mode
decoder and the rest, 18 placements of 17 components) stayed on the companion
site: a guide's `interactive` block is a card that opens another site in a new
tab. On a phone that means leaving the Reader in the middle of a section, losing
the "Things to try" list beside it, and reading the explorer in a different
design.

Corvus is meant to write guides itself later. A guide it writes can't ship new
code, so whatever explorers exist must be pieces a guide picks and configures,
not components tied to one chapter.

## Decision

- **Explorers are part of the web app**, in `apps/web/src/features/explorers/`,
  grouped by topic (`disk/`, `filesystem/`, `kernel/`, `stat/`, …), not by
  chapter. Each is a React component with its logic in `*.logic.ts` and its CSS
  beside it, drawn with Corvus's tokens and a small kit of shared controls
  (`kit/`: frame, segmented choice, stepper, slider field, readouts).
- **A catalog names them.** `packages/shared/src/explorers.ts` lists every
  explorer: a stable kebab-case name, its title, what it teaches, its topics,
  and the parameters a guide may set (each a fixed set of values with a
  default). The web app maps each name to a lazily loaded component; the type
  checker requires one for every catalog entry. The catalog is plain data so
  the server and, later, guide generation can read it without React.
- **A guide places an explorer with a leaf directive:**
  `::explorer[Disk geometry]{name=disk-geometry focus=timing highlight=block}`.
  The label is optional; when given it shows as a quiet title above it.
  Nothing in a guide runs code: it names an explorer and sets parameters the
  catalog allows. The
  `interactive` block with an `href` stays for explorers that live elsewhere.
- **`corvus guide add` checks placements**: an unknown name, an unknown
  parameter or a value it doesn't allow fails the add, like a broken
  ref does.
- **The Reader renders explorers inline**, within the text measure as on the
  companion site, each loaded on demand with its own error
  boundary, so a broken explorer shows a line of text and the section still
  reads. They lay out by their own width (container queries) and work at
  phone width and by touch.
- **`three` is added to `apps/web`** for the 3D disk explorer only; it loads
  with that explorer, not with the app.

This supersedes ADR-0008's "an explorer card links to an explorer that runs
elsewhere" for explorers in the catalog.

## Consequences

- Chapter 6 reads with its explorers in place, in Corvus's design, in both
  themes and on a phone.
- A new explorer is a code change: a component plus a catalog entry. Guides,
  imported or generated, can only use what the catalog offers, and the catalog
  tells a generator what that is.
- Explorer state isn't saved; leaving a section resets it, like a predict
  block.
- The import script now writes `explorer` blocks for the components it knows.
- The companion site keeps its own copies; changes there don't reach Corvus
  until they are ported.
