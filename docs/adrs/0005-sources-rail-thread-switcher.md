# ADR-0005: Sources in the rail, threads in a switcher

**Status:** Accepted; partly superseded by
[ADR-0007](0007-files-open-in-the-rail.md) (files open in the rail, not the
right panel)

**Date:** 2026-11-28

## Context

`docs/ui.md` gave the left rail to a day-grouped thread list and said sources
have one home, the Sources page; the rail only showed one git status line per
source in its footer. In practice the author rarely switches threads, while
the repo, which Corvus exists to read, had no lasting place on screen. The
NotebookLM layout Corvus started from puts sources on the left, the
conversation in the middle and generated output on the right; the right panel
(Library and File) already plays the third role.

A floating threads panel minimized to a button was considered and rejected:
it hovers over the conversation it navigates, it collides with the composer
and study footer in a phone's thumb zone, and it needs a shadowed layer the
design rules reserve for popovers.

## Decision

- The left rail shows the sources as expandable file trees. Each source kind
  has its own icon and secondary line (git: branch, short HEAD, uncommitted
  count and per-file change marks; folder: file count), and future kinds
  follow the same rule.
- The rail has two collapsible sections, Sources and Chats. Above 820px they
  open independently, each at its content's height until they no longer
  fit, then sharing the height with a draggable split; in the
  phone's rail drawer only one is open at a time. The learner picks what to
  look at; Sources comes first.
- The chat title in the top bar is also a switcher (a popover, a bottom sheet
  below 820px), so chats are one tap away on a phone and with the rail
  hidden. New chat moves to the top bar.
- The Sources page stays as the place to add, re-index and remove sources.
- `SourceDto.git` carries the uncommitted paths so the tree can mark them.

This supersedes the rail section of `docs/ui.md` ("the rail has no Sources
tab"); ADR-0004's structure and conventions are unchanged.

## Consequences

- Chats appear in two places, the rail section and the title switcher. They
  serve different moments: browsing beside the files, and a quick jump.
- Two scroll areas share the rail on wide screens; the phone avoids that by
  showing one section at a time.
- The tree takes over most of the file browser dialog's browsing role; the
  dialog stays for the Sources page, folder refs and Expand.
- With many or large sources the rail may need a filter or "reveal open file";
  both are deferred until needed.
- Replacing threads with persistent bots is left open (parking lot) until the
  author has seen how threads work in this layout.
