# Sources page

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

Route: `#/n/:id/sources`. Manages adding, re-indexing, and removing sources for
the active notebook (the rail only browses them). The right panel is hidden.

## Table

Columns: ID, kind, root path, git branch/HEAD, file and chunk counts, last
indexed time, watcher status, **Agent edits** (a switch, on by default, for
git and folder sources: whether the agent may edit their files), and icon
actions (**Browse**, **Re-index**, **Remove** with tooltips). Uploaded files
show kind `uploaded`, `"Copy of <name>"` as path, and `—` for watcher and
agent edits; books show `—` for agent edits too. A cloned repository shows
`"Clone of <address>"` as path (its tooltip says when it was last pulled), `—`
for agent edits, a red **pull failed** badge with the reason as tooltip when the
last pull failed, and a **Pull** action that pulls now and reports what came in.

Below 820px, each source renders as a card with labeled 40px action buttons,
omitting irrelevant fields; the top bar serves as the page heading.

## Add panel

Opened via **Add source** (shared with the rail dialog). Four-way selector:
**Upload files** (default), **Book from a PDF**, **Website**, or **Folder or
repo** (short labels `Files` / `PDF` / `Web` / `Folder` when the switch is
narrower than 620px, as in the rail dialog).

- **Upload files:** drag-and-drop zone / file picker for `.md`, `.markdown`, or
  `.mdx` files up to 512 KB each. Each valid file gets a row with size, remove
  button, and auto-deduplicated source ID; invalid files show struck-through
  with a reason and are skipped. **Add N files** uploads sequentially, keeping
  failed rows visible with their server error.
- **Book from a PDF:** upload a PDF and review chapters; pending jobs appear
  below. See [Book from a PDF](pdf.md).
- **Website:** web address, source ID (suggested from the URL's last
  meaningful path segment, e.g. `bgc` for `beej.us/guide/bgc/html/`, else the
  site name) and an optional title (the page's own title when empty).
  **Import** fetches and converts on the server while a status line says so;
  the dialog closes on success. When pages or images were skipped, the form
  stays open listing them (up to 8) with a **Done** button.
- **Folder or repo:** path or repository address and auto-slugged source ID;
  kind, ignore globs, and role globs sit under **More options**. An address
  (`https://…`) is cloned instead: the help line says Corvus clones it, keeps it
  read-only and pulls it every hour, the kind selector hides, and the button
  reads **Clone & index**.
