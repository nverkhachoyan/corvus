# Generate dialog

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

Base UI dialog opened from the [Library](library.md)'s **+ Quiz** / **+
Flashcards** buttons (bottom sheet below 820px with 44px controls and a
full-width Generate button). On desktop, focus starts in the topic field; on
touch screens, focus stays on the sheet so the keyboard does not cover choices.

- **Header:** artifact kind and close button.
- **Controls:** pill selectors for **Number of questions / cards** (Fewer,
  Standard, More), **Difficulty** (Easy, Medium, Hard; defaults to Standard and
  Medium), and **Sources** (All or one source, shown when multiple sources
  exist).
- **Topic:** `"What should it cover?"` textarea with an example placeholder and
  hint `"Leave empty for this week's work"`. Any explicit count written in the
  topic overrides the count selector.
- **Footer:** Cancel and Generate (`Ctrl+Enter`).

Submitting formats the choices into a prompt (`generateRequest`) and sends it in
the current chat (or a new chat if none is open); there is no separate generate
API endpoint. Dismissed with `Esc`, the close button, or a backdrop click.
