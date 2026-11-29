# Generate dialog

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

A Base UI dialog, opened from the [Library](library.md)'s make buttons; a
bottom sheet below 820px, with 44px choices and a full-width Generate at the
bottom. With a mouse the topic box takes focus; on a touch screen the sheet
does, so the keyboard stays down until you tap the box.

- **Header:** the kind's name and a close button.
- **Pill choices:** **Number of questions / cards** (Fewer with its count,
  Standard, More with its count) and **Difficulty** (Easy, Medium, Hard), with
  Standard and Medium preselected, plus **Sources** (All, or one) when there
  is more than one source.
- **Topic:** "What should it cover?", a text area with one example as its
  placeholder and "Leave empty for this week's work" under it (a count written
  there still wins over the setting).
- **Footer:** Cancel and Generate (Ctrl+Enter). It runs in the open chat, or
  starts a new one.

Generate turns the choices into one chat message (`generateRequest`) and
sends it; generation always goes through the agent, and there is no separate
generate endpoint. Esc, the close button or a backdrop click closes it.
