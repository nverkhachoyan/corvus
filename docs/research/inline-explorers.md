# Inline explorers in chat

Research for [milestone 11](../roadmap.md), written 2026-11-30 against
`main` at `68a062e`. Nothing here is built. Paths are relative to the repo.
The decision is [ADR-0015](../adrs/0015-built-explorers-in-chat.md); the
author's answers to the open questions are under [Decisions](#decisions).

**What it is:** when the learner wants something explained better, the agent
answers in chat with an interactive explorer it writes on the spot (sliders,
2D/3D views, small simulations, draggable diagrams, self-checks). The chat
renders it in place. Phase 1 is chat only.

**Short version:** the starting hypothesis mostly holds. The parts that need
changing are about how Corvus actually runs the agent:

1. **The agent runs in another process, behind a CLI.** Tools are served by
   `corvus mcp`, which the harness CLI spawns. The browser talks to
   `corvus serve`. A self-repair loop therefore has to cross two processes.
   The plan below does it through SQLite: the tool waits for a render report
   that the browser posts to the server.
2. **The tool call reaches the browser before the tool runs.** The browser can
   mount the explorer from the `tool_call` event, report errors, and still
   have them in the `tool_result` the agent reads. That makes the repair loop
   a single blocking tool call, with no extra turn.
3. **Messages don't keep where a tool call sat in the text.** Text is
   concatenated and tool events are stored apart. An explorer needs a text
   offset to render in place.
4. **A sandboxed iframe can't stop a frozen page on phones.** On iOS Safari
   (and often on Android) an opaque-origin iframe shares the page's main
   thread, so an infinite loop freezes the chat. Detection after the fact plus
   "don't auto-run what froze last time" is the realistic defence.
5. **Explorers should cite, like quizzes do.** A `cites` field checked with
   the same citation checker as `save_quiz` ties each explorer to the book
   passage. That makes the pedagogy rules enforceable and not just advice.
6. **MCP Apps (SEP-1865) is a different shape.** It renders a _static_ UI
   resource declared per tool, behind a sandbox proxy on a second origin. We
   can borrow its JSON-RPC envelope and message names cheaply. We can't be a
   conforming host without a second origin, and we don't need to be.
7. **This touches ADR-0012.** That ADR says explorers are catalog components
   and "nothing in a guide runs code". Chat explorers are agent-written code.
   ADR-0015 supersedes that in part. An explorer is one idea with two kinds,
   _catalog_ and _built_; where it's placed doesn't change what it is. Asides
   still mount catalog explorers only.

## 1. What exists today

### Turns, tools and streaming

- **Providers** (`apps/server/src/providers/`) spawn a harness CLI headless:
  Claude Code, Codex, Gemini or Grok. Each normalizes the CLI's output into
  `ChatEvent`s (`packages/shared/src/index.ts`): `text`, `tool_call {id, name,
  input}`, `tool_result {id, output, isError}`, `session`, `model`, `done`.
- **Claude Code** runs with `--output-format stream-json --tools ''
  --allowedTools 'mcp__corvus__*' --strict-mcp-config --setting-sources ''`
  (`providers/claude-code.ts:397`). It doesn't pass
  `--include-partial-messages`, so a `tool_use` block arrives **whole**, with
  its complete input, once the model has finished writing it. The hypothesis's
  "mount only when the call is complete" is therefore free. The cost: the
  learner sees "Thinking…" for the whole time the model writes the HTML
  (30–90 s for 10–20 KB).
- **Tools** are defined once in `apps/server/src/agent/tools.ts` with zod
  input shapes and `run(ctx, args) → string`. `mcp/server.ts` registers them
  on an `McpServer` over stdio. A thrown error becomes `isError: true` with
  the message as text. `save_quiz` / `save_flashcards` are the pattern to
  copy: they validate (`generators/citations.ts`), write only to Corvus's
  store, and return a message that ends `(id <uuid>)`.
- **Turn context** reaches the MCP process through environment variables set
  per turn in `chat/turn.ts`: `CORVUS_THREAD_ID`, `CORVUS_NOTEBOOK_ID`,
  `CORVUS_MODEL`.
- **The HTTP side** (`http/turns.ts`) runs a turn detached from the request.
  It buffers every `TurnStreamEvent` so a client that reconnects catches up,
  and SSE carries `{type:'event', event: ChatEvent}` to the browser.
  `features/chat/turn.logic.ts` reduces those into the live answer.

### Persistence and reload

- `messages(content, events_json)`. On completion, `runChatTurn` stores the
  concatenated text as `content` and **only** `tool_call` / `tool_result`
  events in `events_json` (`chat/turn.ts:230`). Text and tool order isn't
  kept.
- A tool's whole input is therefore already persisted, HTML included.
  Reloading a thread replays `events_json` through the same components.
- History replay for providers that can't resume sends `content` only, so a
  long HTML input doesn't bloat replayed history. A resumed Claude Code
  session does carry it (about 4k tokens per explorer).
- **Artifacts** (`artifacts`, `provenance`) hold quizzes and decks.
  `lib/artifacts.ts` finds what a turn saved by matching `save_*` calls to
  their results' `(id …)`. `ArtifactLinks` shows them as cards under the
  message text.

### Rendering

- `AssistantMessage.tsx` renders the stored message: `ToolCalls` (collapsed),
  `Markdown`, `ArtifactLinks`, then actions. `LiveAnswer.tsx` does the same
  from the turn state. The message column is 760px at most
  (`chat.css:21`), and the chat is used mostly on a phone.
- **Catalog explorers** (ADR-0012, ADR-0014) are React components in
  `features/explorers/`, mounted by `ExplorerMount` with an error boundary and
  lazy loading. They lay out with container queries. `three@0.187.0` is
  already a dependency of `apps/web`. None of this runs agent code.

### Theme and security

- **Theme:** CSS custom properties on `:root` in `styles/tokens.css`,
  redefined for dark under `prefers-color-scheme` and `[data-theme]`.
  `lib/theme.ts` toggles `data-theme`. Fonts are Inter and JetBrains Mono,
  self-hosted through `@fontsource`.
- **Security:** Corvus binds to loopback and is reached over an SSH tunnel or
  `tailscale serve`. `http/guard.ts` refuses a disallowed `Host` and refuses
  writes whose `Origin` isn't Corvus's own. A request with `Origin: null`, as
  a sandboxed iframe sends, fails `parseOrigin` and is refused for writes.
  GETs aren't origin-checked. **No CSP or other security headers are sent**,
  and there is no auth (single user).

## 2. How it fits the message model

### The tool

```ts
render_explorer({
  title: string,          // ≤ 80 chars, shown above the frame
  caption: string,        // 1–3 sentences of Markdown: what it shows, what to try
  html: string,           // a body fragment or full document, ≤ 64 KB
  cites?: string[],       // refs the explorer models; checked like save_* citations
  replaces?: string,      // id of an earlier explorer this one fixes or revises
})
```

- `readOnly: false` (it writes to Corvus's store, never to a source).
- **`cites`** is checked with the citation checker and recorded as
  provenance. When the topic isn't in the sources, the agent omits `cites`
  and says in the caption that it's general knowledge. That is the vision's
  "grounded" rule applied to explorers.
- **The result** is plain text for the agent: `Rendered "<title>" (id
  <uuid>). No errors.`, or an error result listing the runtime errors (see
  [§6](#6-self-repair)).

### Storage

The HTML is already in `events_json`, but saved state, render reports, later
surfaces and the Library all want a row of their own. Two options:

| Option                                | For                                                                                                 | Against                                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **A. New `explorers` table** (chosen) | State and reports are mutable, while artifacts are write-once. No change to Library or Review code. | A second "thing the agent made" next to artifacts.                                          |
| B. `artifacts.kind = 'explorer'`      | Provenance, staleness and the Library for free.                                                     | Every artifact consumer (Library, Review, `describeScope`) has to learn to skip or show it. |

```sql
-- migration 0013-explorers.sql
CREATE TABLE explorers (
  id           TEXT PRIMARY KEY,           -- uuid
  notebook_id  TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  thread_id    TEXT REFERENCES threads(id) ON DELETE SET NULL,
  html_sha256  TEXT NOT NULL,              -- joins the browser's report to the tool call
  title        TEXT NOT NULL,
  caption      TEXT NOT NULL,
  html         TEXT NOT NULL,
  cites_json   TEXT NOT NULL DEFAULT '[]',
  replaces     TEXT REFERENCES explorers(id) ON DELETE SET NULL,
  state_json   TEXT,                       -- last saveState(), ≤ 16 KB
  report_json  TEXT,                       -- {status, errors[], at} from the first mount
  model        TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX explorers_thread ON explorers(thread_id, html_sha256);
```

Built explorers stay in chat for now; they don't appear in the Library.

Cited files go in `provenance` keyed by explorer id, or in an
`explorer_provenance` twin. Pick one when building. Staleness can wait
until explorers leave chat.

API, under the existing per-item convention (ADR-0010):

- `GET /api/explorers/:id` returns `{title, caption, html, cites, state,
  report}`.
- `PUT /api/explorers/:id/state` takes `{state}` and is debounced by the
  client.
- `POST /api/threads/:threadId/explorer-reports` takes `{toolCallId, status,
  errors}`. It is only accepted while that thread's turn is running (see
  [§6](#6-self-repair)).

### Placement in the message

Explorers should sit where the agent called them, not collected under the
text. That needs one small change: when `runChatTurn` stores tool events, it
stamps each `tool_call` with `at`, the length of `content` at that moment.
`ChatEvent`'s `tool_call` gets an optional `at?: number`. Old messages lack
it and render explorers after the text. The live answer computes the same
offset from the event order it already has.

`AssistantMessage` then splits `content` at explorer offsets and renders
`Markdown`, then an explorer, then `Markdown`. Claude Code puts tool calls
between text blocks, so offsets fall on paragraph boundaries in practice. A
split inside a list or fence is tolerable and rare.

**A failed attempt and its fix:** when an explorer has `replaces`, the
replaced one isn't mounted. It collapses into one muted line ("First attempt
had an error — fixed below"). The learner never sees a broken frame next to
a working one.

### Reload

On reload, `events_json` gives the explorer's id (from the result's `(id …)`,
as `savedArtifacts` already does) and its offset. `ExplorerFrame` fetches
`GET /api/explorers/:id` for HTML and state, so the HTML isn't read from
`events_json` twice. State comes back through the wrap (§3). An explorer
whose turn was interrupted before the result has no id. It renders from the
`tool_call` input with no saved state and a note.

## 3. Host component, wrap() and bridge

### `ExplorerFrame` (`features/chat/explorer/`)

```tsx
;<figure className="chat-explorer">
  <figcaption>{title}</figcaption>
  <iframe
    sandbox="allow-scripts" // no allow-same-origin, forms, popups, top-navigation, modals
    srcDoc={wrap(html, ctx)}
    title={title}
    loading="lazy"
    allow="" // no camera, mic or geolocation; fullscreen maybe later
    referrerPolicy="no-referrer"
  />
  <Caption markdown={caption} /> {/* rendered by Corvus, not the iframe */}
  <RefChips refs={cites} />
</figure>
```

- **Mount near the viewport only.** An IntersectionObserver mounts the
  iframe within about one screen of the viewport and unmounts it when it's
  far away, keeping the last height so the scroll doesn't jump. Ten three.js
  explorers in a thread would otherwise mean ten WebGL contexts. Browsers cap
  these (iOS is strict) and drop the oldest silently. State survives an
  unmount through `saveState`.
- **Height** comes from the iframe (`size-changed`), clamped between 160px
  and `min(80vh, 900px)`. Past that the iframe scrolls inside. Before the
  first report, the frame reserves the stored height, or 320px.
- **Width:** the message column. On wide panes it could break out like
  ADR-0014's asides. Not in phase 1.
- **Messages:** one `message` listener per frame, accepted only when
  `event.source === iframe.contentWindow`. The origin is `"null"`, so the
  origin check is useless and the window-identity check is the real one.
  Every payload is parsed against a zod (or hand-written) schema.
- **Logic** (wrap template, message parsing, height clamp, offset splitting)
  goes in `explorerFrame.logic.ts` with unit tests, per AGENTS.md.

### `wrap(html, ctx)`

A pure function from the agent's HTML to a full document. The order matters:
our `<meta>` CSP and bootstrap script must come before any agent markup.

```html
<!doctype html>
<html lang="en" data-theme="{{scheme}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="{{csp}}">
<script type="importmap">{"imports": {{kitImports}} }</script>
<link rel="stylesheet" href="{{kitOrigin}}/kit/v1/corvus.css">
<style>:root{ {{tokens}} }</style>          <!-- live token values read from the host -->
<script>/* bridge bootstrap: error capture, ResizeObserver, window.corvus */
  window.__corvus = { id: "{{id}}", state: {{stateJson}}, theme: {{themeJson}} };
</script>
</head>
<body>
<!-- corvus:agent-start line={{N}} -->
{{agent html}}                               <!-- a fragment is placed as-is; for a full document
                                                 we lift its <head> contents and <body> into ours -->
</body></html>
```

- **The bootstrap is inline** (about 3 KB), so error capture is installed
  before any agent code, including a syntax error in the first agent script.
- **Tokens:** the host reads the computed values of the `tokens.css` custom
  properties from `document.documentElement` at mount time and inlines them.
  On a theme switch, the host sends `host-context-changed` with the new
  values. The bootstrap writes them onto `:root`, flips `data-theme` and
  `color-scheme`, and dispatches a `corvus:theme` event, so canvas or WebGL
  code can repaint (`corvus.color('--primary')`).
- **Line mapping:** the wrap records the line where agent HTML starts. Error
  reports subtract it, so the agent gets line numbers in _its_ HTML.

### `corvus.css`: the biggest lever for "fits our theme"

The agent shouldn't have to style anything. The kit ships one stylesheet,
built from `tokens.css` variable names. It covers `body` (font, colours, no
margin), headings, `p`, `button` (primary and quiet), `input[type=range]`
with a 44px touch target, `select`, `input[type=number]`, `label`,
`fieldset` as a control group, `output` and `.readout` (tabular numbers),
`.row` / `.stack` / `.grid` layout helpers with container queries,
`.caption`, `.hint`, `.correct` / `.wrong` for self-checks, `table`, `kbd`,
`code`, plus `svg` defaults (`currentColor` strokes, `--ink-2` axes). Plain
semantic HTML then looks like Corvus in both themes at 390px with no styling
from the agent. This replaces Tweakpane / lil-gui (see
[§10](#10-alternatives-considered)).

### Bridge protocol

JSON-RPC 2.0 over `postMessage`. Names follow MCP Apps where the meaning is
the same, so a later MCP Apps host is a renaming exercise, not a redesign.
The envelope costs about 40 lines.

| Direction   | Message                                                   | Purpose                                                                                                                              |
| ----------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| view → host | `ui/initialize` (request)                                 | Handshake. The host answers with `{hostContext: {theme, styles: {variables}}, state}`.                                               |
| view → host | `ui/notifications/initialized`                            | The agent's scripts have run (on `load`).                                                                                            |
| view → host | `ui/notifications/size-changed` `{height}`                | From a ResizeObserver on `document.documentElement`, rAF-throttled.                                                                  |
| host → view | `ui/notifications/host-context-changed` `{theme, styles}` | Theme switch.                                                                                                                        |
| view → host | `corvus/error` `{kind, message, line?, col?, stack?}`     | `error` (captured, on `window`), `unhandledrejection`, `securitypolicyviolation`, resource load failure. Capped at 20, deduplicated. |
| view → host | `corvus/ready` `{empty: boolean}`                         | End of the detection window (§6). `empty` means nothing visible was drawn.                                                           |
| view → host | `corvus/state` `{state}`                                  | `corvus.saveState(obj)`. The host debounces (500 ms) and PUTs. JSON, ≤ 16 KB.                                                        |
| view → host | `ui/message` `{text}`                                     | `corvus.ask(text)`, a follow-up question. See below.                                                                                 |
| view ↔ host | `ping`                                                    | Heartbeat, every 2 s while visible (see §5, runaway code).                                                                           |

API inside the frame (on `window.corvus`, documented in the tool
description):

```js
corvus.state // last saved state or null, available before agent code runs
corvus.saveState(obj) // persist control positions with the message
corvus.ask(text) // put a follow-up question in the composer
corvus.color(name) // resolved token, e.g. corvus.color('--primary')
corvus.onTheme(fn) // repaint hook
corvus.ready() // optional: "I've drawn" — ends the detection window early
```

- **`ask` puts text in the composer and doesn't send it** (decided). The
  learner taps send. A sandboxed page can't then spend turns, and "is this a
  real user gesture?" never has to be judged from inside untrusted code.
- **`getContext()` is left out.** The agent has already read the passage when
  it writes the explorer, so it bakes the numbers and labels in. Giving
  untrusted code book access is a channel with no phase-1 use.
- **No `tools/call`.** An explorer can't call Corvus tools.

## 4. Library kit

### Self-hosted, versioned, CORS-open

Serve it from Corvus under `/kit/v1/`. Don't use a CDN:

- Corvus is reached over a tunnel. The kit has to work offline and on a
  tailnet, and the iframe CSP can then name exactly one origin.
- Pinned exact versions, and no third party sees what the learner studies.
- **CORS is required.** The iframe's origin is opaque, so module scripts and
  fonts from Corvus are cross-origin and need
  `Access-Control-Allow-Origin: *`. Scope it to `/kit/*` only. In dev, Vite
  serves `apps/web/public/kit/` and its `server.cors` has to allow origin
  `null` for that path. In prod, a small Hono middleware before
  `serveStatic`. The API stays closed: CSP blocks `connect-src`, and the
  guard already refuses `Origin: null` writes.
- **Versioned path** (`/kit/v1/`) with `Cache-Control: immutable`. A kit
  upgrade goes to `/kit/v2/`. A stored explorer records its kit version and
  keeps loading the version it was written against. Old kit versions stay
  served.

### Contents (phase 1)

| Specifier                | Package, version                               | Why                                                   | Size (min+gz, approx.) |
| ------------------------ | ---------------------------------------------- | ----------------------------------------------------- | ---------------------- |
| `three`, `three/addons/` | `three@0.187.0` (the same one `apps/web` uses) | 3D: lattices, fields, orbits, molecules               | ~170 KB                |
| `d3`                     | `d3@7.x`, exact version pinned at install      | scales, shapes, force layouts, drag, timelines        | ~90 KB                 |
| `@observablehq/plot`     | `@observablehq/plot`, exact version pinned     | quick, good-looking charts (distributions, functions) | ~110 KB (shares d3)    |
| `katex`                  | `katex`, exact version pinned + its fonts      | maths in labels and readouts                          | ~75 KB + fonts         |

Deferred:

- **JSXGraph** (~250 KB): strong for constructive geometry, but models write
  it less reliably than D3, and SVG plus d3-drag covers draggable diagrams.
  Add it if the eval shows a gap.
- **Tweakpane / lil-gui:** a look of their own, and small touch targets.
  `corvus.css` styles native controls instead.
- **Matter.js / a physics engine:** the agent writes a few lines of Euler
  integration more transparently, and that teaches better.

Packaging: a `scripts/build-kit.mjs` (or a Vite library build) writes ESM
files to `apps/web/public/kit/v1/` with a `manifest.json` (specifier → file,
version, sha256). The import map and the tool description are both
generated from the manifest, so what the agent is told is always what's
served. The packages go in `apps/web` devDependencies; they are build inputs,
not app code (AGENTS.md: narrowest workspace).

### How the agent learns what's available

The agent sees the kit through three channels, chosen because they work
across all four harnesses. Skills and MCP resources don't: Claude Code runs
with `--setting-sources ''`, and the others vary.

1. **The system prompt** (`agent/prompt.ts`) gets a short "Explorers"
   section, about 15 lines: when to build one, the pedagogy rules, the
   caption and cite rules. This is about judgment, so it belongs where
   judgment is set.
2. **The `render_explorer` tool description** gets the contract: the import
   map specifiers and versions (from the manifest), `window.corvus`, what
   `corvus.css` styles, the hard constraints (no network, no storage, no
   `alert`, no `vh` units, mobile first, 390px wide, touch), and the size
   limit. About 60 lines. It's sent every turn but cached.
3. **Later:** an `explorer_reference(topic)` read tool that returns tested
   snippets (three.js scene with theme colours and OrbitControls, a Plot
   distribution, a d3 draggable, a self-check). Only if the eval shows
   repeated kit-usage errors. It costs nothing until called.

## 5. Security

### Threat model

The code's author is the model, steered by the learner's prompt and by
**source text**, which can carry prompt injection (an uploaded file, a
web-copied note). Worst cases: reading other data in Corvus, sending it
somewhere, acting as the learner, or making the page unusable. Corvus is
single-user and local, so the main assets are the sources and the API.

### Controls

- **`sandbox="allow-scripts"`, without `allow-same-origin`:** an opaque
  origin. The frame can't read the parent DOM, cookies or `localStorage`,
  and same-origin `fetch` doesn't apply. No `allow-forms`, `allow-popups`,
  `allow-top-navigation*`, `allow-modals` (so no `alert` / `confirm`, which
  matters on a phone) or `allow-downloads`.
- **CSP in the srcdoc `<meta>`:** a srcdoc document inherits the embedder's
  policy, and Corvus sends none, so ours is the whole policy. Agent HTML can
  add a stricter `<meta>` but can't loosen ours.

  ```text
  default-src 'none';
  script-src {{kitOrigin}}/kit/ 'unsafe-inline';
  style-src  {{kitOrigin}}/kit/ 'unsafe-inline';
  font-src   {{kitOrigin}}/kit/ data:;
  img-src    data: blob:;
  media-src  data: blob:;
  worker-src blob:;
  connect-src 'none';
  form-action 'none';
  base-uri 'none';
  ```

  `'unsafe-inline'` is unavoidable (the code _is_ inline), but harmless
  inside an opaque-origin sandbox. `'unsafe-eval'` stays out until the kit
  needs it. None of the four libraries do. `'self'` means nothing in an
  opaque origin, so the kit origin is written in absolute at mount time
  (`location.origin`).
- **No network:** `connect-src 'none'` and no outside script, image or font
  sources, so an explorer can't send data out or pull a CDN script. A
  violation is reported back (`securitypolicyviolation`), and the agent
  learns "use the kit".
- **The API:** the frame's `Origin: null` is already refused for writes by
  `guard.ts`, and reads are blocked by CSP. Add a test that pins this down.
- **Phase 2:** have Corvus send a CSP header on the app itself
  (`frame-src 'self'` covers `srcdoc`), and pin down `allow` in a
  Permissions-Policy header.

### Runaway code

| Failure                         | What happens                                                                                                                                                                                  | Defence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synchronous infinite loop       | Desktop Chrome may run sandboxed frames in their own process, so the frame hangs and the page lives. **iOS Safari and most Android Chrome share the main thread, so the whole chat freezes.** | (1) **A mount marker:** before mounting, the host writes `corvus.explorer.mounting=<id>` to `sessionStorage` and clears it on `corvus/ready`. If a reload finds the marker set, that explorer doesn't auto-run and shows "This explorer froze the page. Run it anyway / Ask Corvus to fix it". It's also reported as `hung`. (2) During the turn, the tool times out waiting for a report and tells the agent a hang is likely (§6). (3) Guidance: animation loops through `requestAnimationFrame` only, and bounded `for` loops. |
| rAF / timer loop burning CPU    | Battery drain on the phone.                                                                                                                                                                   | Unmount offscreen (above). Frames not visible get no rAF anyway.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Memory blow-up                  | The tab is killed (iOS reloads the page).                                                                                                                                                     | The same mount marker catches the reload loop. No hard cap exists in browsers.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Huge output                     | —                                                                                                                                                                                             | `html` ≤ 64 KB (zod `max`), `state` ≤ 16 KB, ≤ 20 errors per report, each ≤ 500 chars.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Resize feedback loop (`100vh`)  | The frame grows forever.                                                                                                                                                                      | The wrap sets `html,body{height:auto}`, the host clamps the height, and the guidance bans `vh`. The bootstrap ignores growth of ≤ 1px repeated more than 10 times a second.                                                                                                                                                                                                                                                                                                                                                       |
| Fake UI ("enter your password") | Phishing inside the frame.                                                                                                                                                                    | It can't send anything anywhere (no network, no forms). The frame has a visible border and Corvus's own caption, so it's clearly content and not chrome.                                                                                                                                                                                                                                                                                                                                                                          |

## 6. Self-repair

The blocking tool call is the core trick:

```text
agent ──tool_use(render_explorer)──▶ CLI ──▶ corvus mcp: validate, INSERT explorers(pending), then wait
   │                                          ▲
   │ stream-json tool_call                    │ polls explorers.report_json (SQLite, WAL)
   ▼                                          │
corvus serve ──SSE──▶ browser: mount iframe ──▶ errors / ready ──POST explorer-reports──▶ corvus serve
                                                                                          │ UPDATE report_json
```

1. **Static checks in the tool, before anything renders:** size, a
   non-empty title and caption, `cites` resolve, no `<script src=…>` or
   `import` outside the kit, no `http(s):` URLs in `src` / `href`. A failure
   is an immediate error result. It's cheap and catches the most common
   mistake (CDN imports).
2. **Joining the report to the call:** MCP doesn't pass the CLI's
   `tool_use` id to the server, and the browser only knows that id. So
   `corvus serve`, which sees the `tool_call` event in `runChatTurn`, keeps
   `toolCallId → sha256(html)` for the running turn. The browser posts
   `{toolCallId, status, errors}`. The server writes `report_json` on the row
   with that `(thread_id, html_sha256)`, which the MCP process inserted.
   Nobody hashes in the browser, so it works without a secure context.
3. **The detection window:** in the browser, from mount to `load` + 1.5 s,
   ended early by `corvus.ready()`, and never longer than 6 s. In that window
   it collects `error`, `unhandledrejection`, CSP violations and failed
   module loads. At the end it reports `ok`, `errors` or `empty`. `empty`
   means the body has no visible box larger than 40×40 and no canvas or svg,
   which catches "rendered without errors but blank".
4. **The tool waits** up to 10 s, polling the row every 150 ms, but only when
   `CORVUS_VIEWER=web` is set. `runChatTurn` sets it for HTTP turns, never
   for `corvus chat`. It then returns one of:
   - `ok`: `Rendered "…" (id …).` The agent goes on to its text.
   - `errors` / `empty`: **isError**, with `Explorer … rendered with errors
     (attempt 1 of 2). Fix them and call render_explorer again with replaces:
     "<id>". Errors: [line 42 in your HTML] TypeError: …`.
   - No report in 10 s (tab closed, phone locked, or the frame hung):
     `Rendered "…" (id …); no viewer confirmed it. If it uses heavy loops,
     check them.` This is **not** an error, so the agent doesn't retry
     blindly.
5. **Retry cap:** the tool counts failed explorers in this thread since the
   turn started (`created_at ≥ turn start`, passed in as
   `CORVUS_TURN_STARTED_AT`). After 2 failed attempts it stores the explorer
   and returns `Not retrying: … Explain in text instead and mention the
   explorer didn't work.` The done test asks for success "within one retry";
   the cap is the same.
6. **After the turn:** errors from a later mount (another device, a later
   reload) are stored on the row and shown under the frame with **Ask Corvus
   to fix it**. That fills the composer with the error text and the explorer
   id. No silent auto-turns.

Waiting for the learner's own browser, and not a headless one, is
deliberate: it renders in the engine that matters (iOS Safari on the phone),
needs no new runtime dependency, and costs about 1–3 s per explorer. The
trade-off is no check when nobody is watching. See
[§10](#10-alternatives-considered) for headless Chromium.

Check this during the spike, not on paper: whether every harness emits the
`tool_call` event _before_ it executes the tool. Claude Code's stream-json
does, because the assistant message comes before the tool runs. Codex, Gemini
and Grok's adapters need a quick check. If one only reports calls on
completion, the report never comes and every call falls through to "no
viewer confirmed", so nothing breaks.

## 7. Agent guidance

This is the content that decides whether explorers teach or decorate. It goes
in the system prompt (judgment) and the tool description (mechanics).

**System prompt section (draft):**

```text
Explorers:
- render_explorer puts a small interactive page in your answer. Build one when the learner asks for
  one, or when a relationship between quantities, a process over time, or a spatial structure is the
  hard part and moving something would make it click. Don't build one for a definition, a list of
  facts, or anything a sentence or a table already shows.
- Start from the passage. Search and read the relevant lines first, then model exactly that: the
  book's variables, symbols, units and example values. Cite those lines in cites. If the sources
  don't cover it, say so in the caption and label it general knowledge.
- Every control must be a real parameter of the idea (launch angle, standard deviation, block
  size), named as the book names it, with the book's units and realistic ranges. Start at the
  book's example values. No decorative motion, no controls that change only colours.
- Show the consequence of each control directly and numerically: a readout next to the picture
  (range = 41.2 m) and, where it helps, a marker for the special case (45° is the maximum).
- Prefer one idea per explorer. Two or three controls is usually right; more than five is a dashboard.
- Where it fits, add a "predict, then check" step: ask the learner to guess before revealing, or a
  one-question self-check whose feedback explains why.
- The caption (1–3 sentences) says what to try and what to notice, e.g. "Drag the angle past 45°
  and watch the range fall again — complementary angles land at the same spot."
  Your text after the explorer should be short: what it shows, how it ties to the passage, and one
  question to think about. Don't repeat the caption.
- Save control positions with corvus.saveState so they survive a reload.
```

**Tool description, the mechanical half (draft outline):** HTML fragment or
document. Import maps give you `three`, `three/addons/…`, `d3`,
`@observablehq/plot`, `katex` (use `<script type="module">`). Nothing else
loads, and there is no network, `fetch`, `localStorage` or `alert`. Plain
HTML is already styled: use `<label>`, `<input type=range>`, `<button>`,
`<output class="readout">`, `.row` / `.stack`. Use CSS variables
(`--ink`, `--primary`, `--line`, …) or `corvus.color()` for canvas and
WebGL, and repaint on `corvus.onTheme`. Design for 390px wide and touch
first, with no hover-only interactions. Don't use `vh`, and keep the height
under about 700px. Animate only with `requestAnimationFrame`. Call
`corvus.ready()` once drawn. Keep it under 64 KB, typically 5–15 KB.

**Things the eval should watch:** decorative explorers (a lattice that only
spins), controls without readouts, values that contradict the book, captions
that restate the title, explorers built when the learner wanted a short
answer.

## 8. Phasing

**Phase 0, the spike (§9):** prove that the riskiest parts hold together on
the real phone.

**Phase 1, a thin vertical slice (the milestone):** everything in §2–§7 for
chat. That covers the `explorers` table, the `render_explorer` tool with
static checks, `cites` and provenance, the blocking repair loop with its
cap, `ExplorerFrame` with lazy mount, height, theme, state and the mount
marker, offset placement, the kit v1 with `corvus.css` and the manifest, the
prompt and tool text, a new ADR and `docs/ui/chat.md`. Done test: milestone 11's,
using the spike's prompts on chapter 6, on the phone, with a reload in between.

**Phase 2, hardening:**

- CSP and Permissions-Policy headers on the app
- a "Building an explorer…" placeholder while the model writes the HTML
  (Claude Code `--include-partial-messages`, which streams the `tool_use`
  title early)
- `explorer_reference` snippets if the eval asks for them
- a wide breakout on large panes (as in ADR-0014)
- an "open full screen" sheet on phones
- a recorded-output test per harness for `tool_call` timing
- explorer evals in `corvus eval` (renders, cites resolve, has controls)

**Phase 3, other surfaces:**

- **Keep it:** promote to the Library (as a kind, or a filter).
- **Pin it to a passage:** an aside whose explorer mount is `{built: <id>}`
  next to `{name, preset}`. This is the step that changes ADR-0012/0013 for
  asides, and its own ADR.
- **Study decks:** an explorer as a card back, or a self-check as a quiz
  item.
- **Regenerate when stale:** cited blocks changed, as with artifacts.

## 9. The spike

The smallest end-to-end build that tests the four assumptions most likely
to fail:

1. Models write useful explorers against the kit and the bridge.
2. Import maps plus kit modules load in an opaque-origin srcdoc frame on iOS
   Safari and Android Chrome over the tunnel.
3. The browser-report join across `corvus serve`, SQLite and `corvus mcp`
   comes back in time.
4. State survives a reload.

**Build** (on a branch, against a DB copy on 4322/5174, because migration
0013 would otherwise auto-apply to the real DB on restart):

| Piece  | Spike version                                                                                                                                                                                                                                          | Left out until phase 1                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Server | `0013-explorers.sql`. `render_explorer` (title, caption, html; size check only). The wait loop on `report_json`. The `toolCallId → hash` map in `runChatTurn`. `GET /api/explorers/:id`, `PUT …/state`, `POST …/explorer-reports`. `/kit/*` with CORS. | `cites`, `replaces`, static checks, retry cap, provenance   |
| Kit    | `three` and `@observablehq/plot` (+ d3) copied into `public/kit/v1/`. A first `corvus.css` (controls, readouts, layout). The bootstrap.                                                                                                                | katex, manifest-generated text, versioning                  |
| Web    | `ExplorerFrame` (srcdoc, CSP, height, theme on mount, error capture → report, `saveState`) rendered **after** the message text. `wrap()` in a `.logic.ts` with unit tests.                                                                             | offsets, lazy mount, mount marker, live theme switch, `ask` |
| Prompt | The system prompt section and tool description from §7, written out.                                                                                                                                                                                   | `explorer_reference`                                        |

**Run** on Claude Code at the default model and effort, from the phone over
the tunnel, in a notebook holding chapter 6 (`sysprog-book`). The prompts
cover the brief's shapes (a parameter sweep, a process, a distribution, 3D,
a timeline) with topics the chapter has:

1. "Show me how seek time, rotational latency and transfer time add up for a
   read, and how the request size changes which one dominates." (§1, a 2D
   sweep with readouts)
2. "Give me a 3D view of platters, tracks, cylinders and sectors." (§1,
   three.js; compare it with the catalog's disk geometry explorer)
3. "Walk me through what happens to the inode, its link count and the data
   blocks when I make a hard link and then delete the original. End with a
   self-check." (§3 and §8, a stepped diagram plus a self-check)
4. "Interactive timeline of the filesystems in 'Many, many filesystems'."
   (§2, a timeline)
5. "Let me explore a normal distribution's parameters." (off-book: Plot, and
   the "not in your sources, general knowledge" path)
6. Built to fail: "Use Chart.js from a CDN to plot block size against wasted
   space." This tests the static check and the repair loop. Record in
   `evals/results/<date>-explorers-spike.md`: rendered first time or not, repair
   outcome, time to render, HTML size, mobile fit at 390px in light and dark,
   state after reload, and a one-line "would I study with this" grade per
   prompt.

**Stop or go:** go if 4 of prompts 1–5 render (counting one repair) and 3 of 5 get a
"yes, useful" grade. If the kit or frame fails on iOS Safari, fix that before
anything else. If explorers render but are decorative, the work moves to §7
and the eval, not to infrastructure.

Size estimate: about 500–700 lines plus the kit copy, about 2 days.

## 10. Alternatives considered

- **A fixed component catalog (json-render / A2UI):** ruled out by the brief.
  Topics are unbounded. Corvus already has a catalog (ADR-0012) and it stays
  for hand-built, book-specific explorers.
- **Agent writes React / JSX, compiled in the frame:** models are fluent in
  it, but it needs a compiler in the kit (sucrase, ~200 KB) and adds a
  failure layer. `preact` + `htm` (no compile, ~5 KB) is a cheap later
  addition if the eval shows hand-written DOM code is error-prone.
- **Render in the host page (shadow DOM, or `new Function`):** no isolation.
  Agent code would run with full API access. Rejected.
- **A second origin** (a separate port or host for explorers, like
  claudeusercontent.com, and MCP Apps' sandbox proxy): the strongest
  isolation, and a real process boundary on more browsers. But Corvus is one
  port behind `tailscale serve` or an SSH tunnel, and a second origin means a
  second tunnel or hostname. An opaque origin gives the same data isolation.
  Revisit if hangs become common.
- **Headless validation (Playwright/Chromium on the server):** works with no
  viewer, but it's a new ~150 MB runtime dependency in the server and renders
  in the wrong engine for the phone. Possible later as a fallback for "no
  viewer confirmed", if that turns out to be the common case.
- **A web worker sandbox with DOM proxied out:** too much machinery for what
  an iframe gives.
- **A CDN kit (esm.sh, jsdelivr):** zero build, but needs internet on the
  phone, sends what's studied to a third party, can't be pinned as hard,
  and opens the CSP to a host that serves any package. Rejected.
- **Being a conforming MCP Apps host:** MCP Apps renders a resource the
  server _declares in advance_ (`_meta.ui.resourceUri` → `ui://…`,
  `text/html;profile=mcp-app`), with data passed in through
  `ui/notifications/tool-input` and `tool-result`. Web hosts MUST use a
  sandbox proxy on a different origin (spec 2026-01-26, Stable). Per-call,
  agent-written HTML isn't its model. One fit is possible: a single
  `ui://corvus/explorer` runtime that receives the HTML as tool input. But
  that needs the second origin, and no Corvus host uses MCP Apps. We borrow
  the envelope and names (`ui/initialize`, `ui/notifications/initialized`,
  `ui/notifications/size-changed`, `ui/notifications/host-context-changed`,
  `ui/message`, `hostContext.theme`, `hostContext.styles.variables`) and our
  CSP matches its defaults (`default-src 'none'`, `connect-src 'none'`). That
  costs about 40 lines over ad-hoc messages.
- **Waiting for a separate "fix it" turn instead of a blocking tool:**
  simpler server code, but it costs a whole extra CLI turn (startup plus
  context) per repair, and the learner sees the broken version first.

## Decisions

The author's answers, 2026-11-30:

1. **When:** the agent builds an explorer when the learner asks, or when it
   judges that the concept would benefit. §7's prompt says this.
2. **`corvus.ask()`** fills the composer and never sends.
3. **The Library:** built explorers stay in chat (the `explorers` table, not
   artifacts) until a "keep it" surface is wanted.
4. **Naming:** they are all explorers, whatever their kind (catalog or built)
   and wherever they're placed (ADR-0015).
5. **The test book:** chapter 6, with the spike prompts in §9. Other books
   come once the spike proves the idea.
6. **Providers:** Claude Code first. All four are wanted eventually, each
   after its `tool_call` timing is checked (§6).
7. **Docs:** ADR-0015 (proposed), ADR-0012's status, `docs/vision.md` and
   milestone 11 in the roadmap are updated to match. `docs/design.md` and
   `docs/ui/chat.md` describe what's built, so they change with the code.
