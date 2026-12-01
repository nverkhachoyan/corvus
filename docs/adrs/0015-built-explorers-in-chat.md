# ADR-0015: The agent builds explorers in chat

**Status:** Accepted

**Date:** 2026-11-30

## Context

[ADR-0012](0012-explorers-in-the-reader.md) made explorers part of the web
app: React components from a catalog, which a book's asides mount with a
preset ([ADR-0013](0013-books-and-asides.md)). A new explorer is a code
change. That works for a book Corvus has studied closely. It doesn't work in
chat, where the learner can ask about anything (a curve, a cycle, a
lattice, a timeline) and a catalog can't anticipate the topic.

Chat assistants already answer with small interactive pages that the model
writes on the spot and the client runs in a sandbox. The research in
[research/inline-explorers.md](../research/inline-explorers.md) looks at how
that fits Corvus: tools served by `corvus mcp` to a harness CLI, turns
streamed from `corvus serve`, use on a phone over a tunnel, and no auth.

## Decision

- **An explorer is one idea, wherever it's placed and whoever wrote it.**
  There are two kinds: a _catalog_ explorer (a component from ADR-0012) and
  a _built_ explorer (HTML the agent writes). Both are called explorers in
  the UI and the docs. Where one shows up, in chat today and in an aside or a
  deck later, doesn't change what it is.
- **The agent builds one with a `render_explorer` tool** (`title`, `caption`,
  `html`, optional `cites` and `replaces`). It writes to Corvus's store, never
  to a source. It builds one when the learner asks, or when it judges that
  moving something would make a concept click. `cites` is checked like a
  quiz's citations. Without it, the caption says the content is general
  knowledge.
- **Built explorers live in an `explorers` table** (HTML, caption, cites, the
  last saved state, the first render report), keyed by notebook and thread.
  They aren't artifacts and don't appear in the Library. A chat message
  places one at the text offset where the agent called the tool.
- **They run in `<iframe sandbox="allow-scripts" srcdoc>`, without
  `allow-same-origin`.** A CSP in the document allows no network, and allows
  scripts, styles and fonts only from Corvus's self-hosted kit
  (`/kit/v<n>/`: three, d3, Observable Plot, KaTeX, and a stylesheet that
  gives plain HTML Corvus's look). The kit is versioned, and a stored
  explorer keeps loading the kit version it was written against.
- **An explorer is never a scroll container.** Its frame is exactly as tall
  as its content (every change is reported, overflow included) and can't
  scroll, so a wheel or a swipe over it scrolls the chat. Keeping it compact
  (about 600px at 390px wide) is the agent's job, set in the tool
  description. A safety cap of 2000px stays: past it the rest is cut off and
  the render report carries an error telling the agent to make it smaller.
  The cap also ends the feedback loop a `vh` height makes with an auto-sized
  frame, and the static checks refuse `vh`-style units. No cap at all would
  let one broken explorer grow without end; a lower cap is what made tall
  explorers scroll inside the chat. Wheel events without Ctrl or Cmd never
  reach an explorer's code, so none can take the wheel (OrbitControls zoom,
  for one). Kit v2's canvases let vertical swipes through unless they have
  class `drag`; a canvas dragged in every direction keeps the gesture.
- **The frame and Corvus talk over JSON-RPC 2.0 on `postMessage`.** Message
  names follow MCP Apps where the meaning matches: size, theme, saved state,
  errors and `ask`. `corvus.ask(text)` fills the composer and never sends.
  An explorer can't read sources or call tools.
- **Self-repair happens inside the tool call.** The browser mounts the
  explorer as soon as the `tool_call` event arrives and reports errors to
  `corvus serve`. `render_explorer` waits a few seconds for that report
  (through SQLite) and returns the errors to the agent, which fixes them and
  calls the tool again. After two failed attempts it stops trying.
- **Claude Code first.** The other harnesses come later, once their
  `tool_call` timing is checked.
- Catalog explorers and asides are unchanged: an aside still mounts only a
  catalog explorer, until a later ADR lets it place a built one.

This supersedes in part ADR-0012's "explorers are part of the web app" and
its premise that a new explorer is always a code change. Explorers in the
catalog remain web-app components.

## Consequences

- Corvus runs code written by a model, steered by prompts and source text.
  The sandbox, the CSP and refusing `Origin: null` writes are what keep that
  code away from sources, the API and the network. A test must pin down that
  boundary.
- On iOS Safari a built explorer shares the page's main thread, so a hang
  freezes the chat. Corvus notices it after a reload and doesn't run that
  explorer again on its own.
- Built explorers are as good as the agent's guidance. The prompt's
  explorer rules (controls are real parameters, readouts, start from the
  book's values, cite) and an eval of them are part of the feature.
- An explorer's HTML (5–20 KB) stays in a resumed session's context, and
  writing one takes the model 30–90 s, with no partial output yet.
- Saving a built explorer to a passage or a deck is a later step with its own
  ADR. The `explorers` table is shaped so that it doesn't need a migration
  of the chat data.
