# ADR-0017: A chapter with no sections is one section

**Status:** Accepted

**Date:** 2026-12-01

## Context

[ADR-0013](0013-books-and-asides.md) makes a book's reading copy the
transcription split at its `##` headings, and names each section by its
heading's block. That fits a technical book. A novel's chapters have no `##`
headings: the held-out PDF for milestone 12, Kafka's _The Metamorphosis_,
has three chapters of 7,000 words or more and no headings inside them, so
`book add` refused every one ("has no ## sections").

Section headings can't be made up for it. [ADR-0016](0016-books-from-pdfs.md)
rules out model-written words, and the reading copy must join back to the
original byte for byte, so a heading can't be inserted into the text.

## Decision

- **A chapter with no `##` headings is one section.** It holds the chapter's
  body: everything from the first block after the title, the source note and
  the contents. `00-front.md` keeps those, as before.
- **The section is named after the chapter.** Its file is
  `chNN/01-<chapter slug>.md`, its title in `book.yaml` is the chapter's
  title, and its `block` is its first block, a paragraph, which heads it for
  asides with section scope.
- **No words are added.** The Reader shows the section's title as the page
  title and drops the section's block only when that block is a heading, so
  the opening paragraph stays.
- A chapter with nothing after its front matter is still refused.

This supersedes ADR-0013 in part: "split at its `##` headings" now reads
"split at its `##` headings, or one section when it has none", and "named by
the id of their heading" allows a section's first block.

## Consequences

- Novels and other headingless books go in like technical ones; block ids,
  asides, flags, fixes and `--replace` work unchanged.
- A long chapter is one long page on a phone. Splitting it at points an agent
  picks (between paragraphs, labels kept in `book.yaml`, no words added) is
  in the parking lot.
