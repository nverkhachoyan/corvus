# 2026-11-30: Explorer polish, scrolling and visual rules

Reruns of prompts 2 and 5 from the [spike](2026-11-30-explorers-spike.md), plus a tall one, after
the changes on `explorer-polish`: frames exactly as tall as their content (2000px cap), wheel
events without Ctrl or Cmd kept from explorer code, kit v2 (canvas `touch-action: pan-y`, class
`drag`), and the size, input and look rules in `render_explorer`'s description.

Claude Code 2.1.333 at its default model (it reported `claude-opus-5-5`) and default effort, in
"My notebook" with chapter 6, against a copy of the data dir on 4322/5174. Each prompt was asked
once in headless Chromium at 390px (touch), then each explorer was checked at 390px and 1280px,
in light and dark, by a script (`~/corvus-polish/run-evals.mjs`): frame height against content
height, sideways overflow, headings, raw floats, `position: fixed`, shadows and gradients, font
weights, the canvas's `touch-action`, a real mouse wheel over the frame, and a slider moved and
read back after a reload. Screenshots were read by hand.

**Result:** all three rendered `ok` first time, every frame was exactly its content's height
with no sideways overflow in all four views, and the wheel over each one scrolled the chat
(250px of 250px). Two kit v2 bugs turned up and were fixed in v2 before release (below). The
agent followed the input and look rules, but two of three explorers ran over the ~600px target.

| #   | Prompt                                                                                                                         | Render | Time      | HTML    | Height at 390 / 1280                           | Look and rules                                                                                                                  | State after reload                 | Would I study with this |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ------ | --------- | ------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------- |
| 2   | "Give me a 3D view of a physical disk, its platters, tracks, cylinders and sectors. Add some knobs I can use to play with it." | `ok`   | 2 min 1 s | 8.7 KB  | 886 / 692 px (1270 / 884 before the range fix) | no heading, no raw floats, flat; `enableZoom = false`, canvas has class `drag`, DPR capped at 2, redraws on theme; 7 controls   | slider kept                        | yes                     |
| 5   | "Let me explore a normal distribution's parameters."                                                                           | `ok`   | 31 s      | 4.1 KB  | 705 / 662 px                                   | no heading, no raw floats, flat; said it isn't in the sources                                                                   | slider kept                        | yes                     |
| —   | "Give me an interactive timeline of the causes of WWI."                                                                        | `ok`   | 62 s      | 10.0 KB | 788 / 710 px                                   | one `h3` for the selected event (not a title), flat, one `<b>` at 700; category lanes in status colours; general knowledge said | saves mode and step (not reloaded) | yes                     |

Prompt 2 cited `ch06/01-disks-and-disk-partitions.md` (three ranges) and started from the book's
values; the other two searched first and said the sources don't cover them. Render reports
reached the server 0.1–0.2 s after the explorer was stored.

## Found

- **Kit v2: a stacked label made sliders 140px tall.** corvus.css gives `input[type="range"]`
  `flex: 1 1 140px`, which assumes a row. Prompt 2 put each label's text above its slider
  (`flex-direction: column`, as the reference widget does), so the basis became the slider's
  height: six sliders, about 96px of empty space each. v2 adds `max-height: 44px`; prompt 2 went
  from 1270px to 886px at 390px with no change to its HTML. v1 is unchanged.
- **Kit v2: `<b>` and `<strong>` are 600**, so the weight rule holds for plain markup.
- **Over the height target.** The cut-off cap never came into play, but prompt 2 built seven
  controls (three geometry sliders, three address sliders, RPM) against "2–4 controls", and both
  it and the timeline stayed over ~600px at 390px. The description says it; the agent didn't
  count. Worth watching before tightening the wording further.
- **Category colours.** With four categories (Militarism, Alliances, Imperialism,
  Nationalism) the timeline used `--danger`, `--success`, `--warning` and `--primary`, so red and
  green mean "a category" in the same explorer whose `.wrong` and `.correct` mean right and
  wrong. Argues for `--cat-*` tokens (see the proposals).
- **Label rows in a column.** In prompt 2 each label's name and value sat centred and joined
  ("Platters4"): corvus.css's `label { align-items: center }` keeps the agent's space-between
  span from stretching once the label is a column. Cosmetic; left for now.
- Not checked here: iOS Safari (touch over a frame, `pan-y` canvases), which needs the phone.
