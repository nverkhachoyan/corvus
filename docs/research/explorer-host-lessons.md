# Explorer host: lessons from a reference widget, and what to do next

It compares Corvus's explorer host (ADR-0015) with claude.ai's inline-widget host, using the 3D
hard-disk widget saved as [reference-hard-disk-widget.html](reference-hard-disk-widget.html) (the
fragment) and the page as that host serves it (not kept here: it is mostly the host's own
stylesheet). The scrolling fixes it prompted are built (frames exactly as tall as their content,
the wheel guard, kit v2's `pan-y` canvases). Costs: S is under half a day with tests, M a day or
two, L more.

**Status (2026-12-01):** §1, §2's context-loss fallback, §3, §4's progress step and §5 are built.
§4's preview is recommended against for now and §6 found no problem to fix; both stay in the
[parking lot](../parking-lot.md).

## How the work splits

The reference host does little, and it does it in CSS: the fragment sits in a full-width
`#vis-container` with `overflow: hidden`, the body has 16px padding on the surface colour,
scrollbars are hidden while live, and no height cap shows anywhere. Wide content gets a
horizontal-only scroller (`overflow-x: auto; overscroll-behavior-x: contain`) with fades at the
edges. The saved page doesn't include the bridge script (resize, `sendPrompt`), so how it
measures can't be read from it.

The widget does the rest by hand: it caps `devicePixelRatio` at 2, resizes the renderer from a
`ResizeObserver`, guesses dark mode from the body's text colour and hard-codes a palette for
each theme, orbits on drag with pointer capture, takes no wheel, labels itself with an
`sr-only` heading, and offers follow-ups as `sendPrompt` buttons. Corvus already gives an
explorer the theme (tokens, `corvus.color`, `corvus.onTheme`) and `corvus.ask`; the gaps are
categorical colours and the canvas plumbing.

## 1. The lazy margin doesn't work (built)

`ExplorerFrame` mounts a stored explorer within `100% 0px` of the viewport using an
`IntersectionObserver` with the default root. The chat scrolls inside `.chat-scroll`, and an
observer's margin applies only to its root: the scroll container still clips the target. In a
probe, an explorer 100px below the chat's visible area was already unmounted. So every explorer
unloads as it leaves the screen and reloads (kit, scene, saved state) as it comes back into
view, which is the jump the margin was meant to hide.

Fix: observe with `root` set to the chat's scroll container (passed down, or the nearest
scrollable ancestor), keeping `100% 0px`, plus a browser test that one screen away is still
mounted and two screens away isn't. It mounts more frames at once, which matters for §2.

## 2. Pausing offscreen animation (no wrapper; context-loss fallback built)

Measured with bare sandboxed `srcdoc` frames inside a scroll container, in this repo's Vitest
browsers:

| Engine          | rAF on screen | rAF offscreen | `setInterval` offscreen |
| --------------- | ------------- | ------------- | ----------------------- |
| Chromium (1255) | 60/s          | 0/s           | unchanged               |
| Firefox 159     | 60/s          | 1/s           | unchanged               |

Both engines already hold a requestAnimationFrame loop in an offscreen opaque-origin frame, and
the description tells explorers to animate only with requestAnimationFrame. A bootstrap that
wraps rAF behind an in-frame `IntersectionObserver`, or a host visibility message, would add
nothing on these two. iOS Safari is unmeasured; check it on the phone before deciding there.

WebGL is the real limit: with 24 frames each holding a context, Chromium dropped the oldest 8
(a 16-context cap shared by all our frames); Firefox dropped none. Lazy unmounting keeps the
count low, but a chat with many 3D explorers close together could still lose one, and a lost
context is a blank canvas with no explanation. Cheap fallback: the bootstrap listens for
`webglcontextlost` (capture on `document`) and tells the host, which shows "Paused. Tap to
reload" or reloads the explorer when it next comes into view.

Built as the note: the host puts the frame away behind "Paused to save memory. Tap to reload" and
remounts it with its latest state on a tap. Reloading on its own when in view was the other
choice, but a reloaded frame takes a new context and so drops the then-oldest one, which may be
in view too: two frames could keep evicting each other. A tap can't loop, and an explorer that
scrolls out of the mount range and back is a fresh frame anyway. A browser test loses a context
with `WEBGL_lose_context` in Chromium and Firefox, and in Chromium mounts 17 frames and sees
exactly one paused (it takes under a second).

## 3. Live-to-stored remount (built)

The frame reloads at the end of a turn, twice:

1. When the turn ends, `liveThreadId` turns null and `ExplorerSlot` switches from
   `ExplorerFrame` to `StoredExplorer`, which shows a placeholder until `useExplorer` loads.
2. The stored message then replaces the live one: `LiveAnswer` unmounts and `AssistantMessage`
   mounts, a different tree, so React remounts everything under it.

Neither needs to happen. The stored message's events carry the same `html` as the live call, and
`FrameDoc` already builds its document once per mount. The change: `ExplorerSlot` always renders
one `ExplorerFrame` from `call.html` and fetches the stored row only to seed state and kit version
on a fresh mount; and `ChatView` renders the live answer and the message it becomes as the same
component under the same key (for example the id of the user message it answers). A browser test
can count frame loads across a turn ending. Gain: no reload, no re-initialised 3D scene, no drag
lost, at the moment the learner is most likely to be using it.

## 4. Streaming preview (progress built; preview parked)

What the harness emits, checked with Claude Code 2.1.333 (`-p --output-format stream-json
--verbose --include-partial-messages`, a Write call with 3 KB of HTML): the tool's input arrives as
`stream_event` → `content_block_delta` / `input_json_delta`, about 20 characters every 50 ms,
inside the long string value. The `content_block_start` names the tool at once, and the complete
`tool_use` only arrives at the end, 8.8 s later. A 9–12 KB explorer is roughly 30–40 s of input
that today shows as "Thinking…".

Corvus doesn't pass `--include-partial-messages`. Turning it on also streams the answer's text as
tokens instead of whole blocks, so the Claude Code provider has to parse `stream_event` lines and
the turn must not store partials. Two steps:

- **Progress (S–M):** a transient event per `render_explorer` call ("Writing the explorer… 6 KB"),
  not stored, replaced by the explorer on `tool_call`. Token-streamed text comes with it.
- **Preview (M–L):** decode the partial `html` string tolerantly (escapes cut mid-way), render
  its `<style>` and markup in a frame whose CSP allows no scripts, and swap to the real frame on
  `tool_call`. It needs an ordering rule in the description (a short `<style>`, then the markup,
  `<script>` last). It shows less than it sounds: a 3D or canvas explorer is an empty stage and
  some controls until its script runs (prompt 2 in the polish evals).

Other harnesses need their own check before either.

**Preview: recommendation (2026-12-01).** Don't build it yet. In the nine stored explorers (the
main data dir and the spike and polish eval copies), the markup before the first `<script>` is
1–3 KB of 4–12 KB, 13–38% of the html, and only one has any static SVG shapes; the other eight,
the two 3D ones among them, draw everything from script. A preview would show a heading, some
controls and an empty stage for the first quarter or so of the writing time, then stay frozen for
the rest while the script streams, which says little more than "Writing the explorer… 6 KB" does.
Cost: M–L, about two days. `tool_input` carries only a character count today, so the Claude Code
provider would forward the partial input as throttled deltas over SSE (not stored); the web app
needs a tolerant decoder for a JSON string cut anywhere (escapes, surrogate pairs) with unit
tests, a frame whose CSP allows no scripts and keeps the real frame's width so the swap on
`tool_call` doesn't jump, an ordering rule in the description, and browser tests in both engines.
If the progress line proves too little, a cheaper step comes first (S): show the title and
caption as soon as they stream, since they arrive before `html`.

## 5. Categorical colours (built)

In the [polish evals](../../evals/results/2026-11-30-explorer-polish.md) the WWI timeline coloured
its four category lanes with `--danger`, `--success`, `--warning` and `--primary`, so red and green
meant "a category" next to self-check buttons where they mean wrong and right. The reference widget
hard-codes a palette per theme for the same reason.

Add `--cat-1` … `--cat-6` to `styles/tokens.css` with light and dark values, add them to
`TOKEN_NAMES`, and list them in the description ("for series and categories; status colours only
for status"). The tokens are inlined by `wrap()` and resent on a theme switch, so this needs no kit
version and reaches stored explorers too. The cost is choosing the six: at least 3:1 against
`--surface` for marks and 4.5:1 where used as text, in both themes, and still distinct with
colour-vision deficiencies.

## 6. Canvas helpers (parked: nothing to fix)

`corvus.fitCanvas(target, el, draw)` in the bootstrap: a `ResizeObserver` on `el` that sizes a
three renderer or a 2D canvas to it with `devicePixelRatio` capped at 2, and calls `draw` on
resize and on a theme switch. It would live on `window.corvus` (host-side, no kit version) and
replace about 1 KB of boilerplate per canvas explorer. The evidence for it is thin: prompt 2's
explorer did all of it correctly by hand (DPR cap, `ResizeObserver`, `onTheme` redraw). Worth it
if later evals show blurry or mis-sized canvases, or to save the agent tokens and time.

**Checked (2026-12-01).** Of the nine stored explorers (main data dir, spike and polish eval
copies), two draw on a canvas, both three.js; the other seven are SVG, HTML or Plot. Both cap
`setPixelRatio` at `Math.min(devicePixelRatio, 2)`, size the renderer with
`setSize(clientWidth, h, false)` from a `ResizeObserver`, update the camera's aspect, and rebuild
or redraw in `corvus.onTheme`. Mounted with `wrap()` in Chromium at 390px and then 800px, each
canvas's backing store followed its CSS size exactly (362×300 → 772×300 and 362×320 → 772×320),
and both animate with requestAnimationFrame, so a resize is redrawn on the next frame. No blurry,
mis-sized or stale canvas, so `fitCanvas` stays parked until an eval shows one.

## Also seen

- The reference host scrolls wide content sideways with edge fades; Corvus clips it now that the
  frame can't scroll. None of the three evals produced wide content, so leave it unless they do.
- Its widget names itself for screen readers with an `sr-only` heading. Corvus's frame has the
  explorer's title as its `title`, which covers the same need.
