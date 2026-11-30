# Sources page

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

`#/n/:id/sources` is where a notebook's sources are added, re-indexed and removed; the rail only
browses them. The right panel is hidden here.

## Table

Columns: id, kind, root path, branch and HEAD, file and chunk counts, last
indexed, watcher, and actions (Browse, Re-index, Remove as icon buttons with
tooltips). An uploaded file shows as kind `uploaded`, "Copy of <name>" for its
path, and `—` for the watcher.

Below 820px each source is a card with labelled 40px action buttons, lines
that don't apply to its kind left out and "Indexed 5m ago" spelled out, and
the page heading is left to the top bar.

## Add panel

"Add source" opens the add panel (the same panel as the rail's Add source
dialog): a two-way switch, **Upload files** (the default) or **Folder or
repo**.

- **Upload files** ([ADR-0006](../adrs/0006-uploaded-files-as-sources.md)):
  a dashed drop zone that is also the file picker (on a touch screen it only
  says "Choose Markdown files"); `.md`, `.markdown` or `.mdx`, up to 512 KB
  each. Each picked file gets a row: its name, size, a remove button and an
  ID taken from the file name, with `-2`, `-3`… when that id is taken. A file
  that can't be uploaded is struck through with the reason and skipped.
  "Add N files" uploads them one at a time; a file that fails keeps its row
  with the server's error, and the rest are added. Each file becomes its own
  source.
- **Folder or repo:** the root path first, then the id, which follows the
  folder's name (slugged) until it is edited; kind, ignore globs and role
  globs sit under More options.
