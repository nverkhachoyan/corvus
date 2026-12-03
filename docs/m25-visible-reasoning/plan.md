# Milestone 25: Visible Reasoning

## Goal

While the agent works, you can see what it's thinking and doing, and
afterwards you can look back at how it got to an answer without it getting in
the way. The model's reasoning streams into a quiet, collapsible "Thinking"
block in the answer, each tool row says how long it took, and a failed turn
points at the step that failed.

## Why now

- Every provider Corvus drives already streams reasoning, and Corvus drops it.
  Until text arrives, the answer shows nothing but a grey "Thinking…" line,
  which on a slow turn (book_toc, three reads, a quiz save) can last a minute
  or more.
- The tool rows became readable (Searched "…" · 5 hits, Read The statx() System
  Call · p. 279). Reasoning and timing are what's left of how the answer came
  together, and they belong in the same place.
- Studying means checking an explanation. Seeing _why_ the agent picked a
  passage or ruled something out helps you trust the answer, or catch it
  when it's wrong.

## Plan

### 0. Check what each provider actually sends

Before building, record one real turn per provider (fixtures under each
provider's tests) and confirm the shape below. Reasoning may be summarised
rather than raw, may need a flag, or may be missing on some models. Settle
that here, and leave a provider without reasoning as it is: no block, no
error.

| Provider (file)                | Where reasoning comes from                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code (`claude-code.ts`) | `stream_event` → `content_block_start` with a `thinking` block, then `content_block_delta` `thinking_delta`; complete `assistant` messages carry `thinking` blocks |
| Codex (`codex.ts`)             | `item/reasoning/summaryTextDelta` (and `item/completed` with a `reasoning` item); may need `model_reasoning_summary` set on the turn                               |
| Gemini, Grok (`acp.ts`)        | `session/update` with `sessionUpdate: 'agent_thought_chunk'`                                                                                                       |

### 1. A `thinking` chat event (`packages/shared/src/index.ts`, `apps/server/src/providers/`)

- Add `{ type: 'thinking'; text: string; at?: number }` to `ChatEvent`.
  Providers emit deltas as they arrive. Like `tool_call`, Corvus sets `at`
  (the answer's text length at that moment) in `chat/turn.ts`, so the block
  renders where the model thought, between text and tool calls.
- Claude Code: handle `thinking_delta` in `parseStreamEvent`. When the
  complete `assistant` message arrives, skip `thinking` blocks already
  streamed, as `unstreamedText` does for text.
  Redacted thinking (`redacted_thinking`) emits nothing.
- Codex: map the reasoning summary deltas, deduping on item id as for agent
  messages.
- ACP: map `agent_thought_chunk` text content.
- Tests for each provider from the recorded fixtures: deltas in order, nothing
  emitted twice, and no `thinking` events when the provider sends none.

### 2. Storing it (`apps/server/src/chat/turn.ts`, `chat/threads.ts`)

- Stored events today are `tool_call` and `tool_result` only. Also keep
  `thinking`, merged: consecutive deltas with no text or tool call between
  them become one event, so a turn stores a handful of segments rather than
  hundreds of deltas.
- Cap a stored segment at about 20 KB (cut with a marker) so a long reasoning
  run can't bloat `events_json`.
- `parseEvents` accepts the new type. Old messages have none, so no
  migration is needed.
- Reasoning is never sent back to the model as history, and never counted as
  the answer's text (Copy, Pin, Quiz on cited refs all ignore it).

### 3. Timing for tool calls (`chat/turn.ts`, `packages/shared`)

- Corvus stamps `startedAt` on `tool_call` and `durationMs` on `tool_result`
  as they pass through `turn.ts` (set by Corvus, not providers, like `at`).
- `done` already carries `durationMs`. The turn's summary line can use it.

### 4. The Thinking block (`apps/web/src/features/chat/`, `docs/ui/chat.md`)

- **Live:** the grey "Thinking…" line becomes a block that streams the
  reasoning in muted, smaller text with a slow shimmer on its label
  ("Thinking"). It shows only the last few lines, so it never pushes the
  answer off a phone screen, and tapping it shows the rest.
- **Done:** it collapses to one muted line, `Thought for 14s`, with a chevron.
  Expanding shows the full reasoning as Markdown, with refs as chips (it often
  names the passages it means to read).
- **Order:** segments render at their `at`, interleaved with text and
  explorers the way `AnswerBody` already places explorers. Tool rows stay in
  the tool list above the answer, so a turn that thinks, searches, thinks
  again and answers shows two Thinking lines and one tool summary.
- Tool rows show their duration on the right (`1.2s`), muted, and only once
  it's over 0.5s. The collapsed summary adds the turn's total (`Searched 2 ·
  read 5 · 18s`).
- **Failed turns:** if a turn fails or is stopped while a tool is running,
  that row shows Failed or Stopped rather than spinning forever, and the
  `Failed: …` line names it ("Failed during Read The statx() System Call").
- Logic (segment placement, merging for display, duration formatting) goes in
  `*.logic.ts` with unit tests. A browser test streams thinking → tool →
  thinking → text and checks the live block, the collapse, and the order.

### 5. A setting to hide it

- Settings gets **Show thinking** (on by default). Off hides the blocks
  everywhere but keeps storing them, so turning it back on shows past turns
  too. Kept with the global settings (M19), not per browser.

## Out of scope

- Asking for _more_ reasoning: effort already covers that (M19).
- Showing reasoning in the PDF agent pass or the fix view's Ask the agent.
- Searching or quizzing on reasoning text.

## Done when

- [x] Each provider's real reasoning shape is recorded as a fixture, and the
      ones that send none are noted in `docs/design.md`.
- [x] Claude Code, Codex and ACP providers emit `thinking` events, with tests.
- [x] Reasoning is stored as merged, capped segments and survives reload; old
      messages load unchanged.
- [x] The live Thinking block streams and stays short on a phone; a finished
      turn shows `Thought for Ns`, collapsed, in the right place.
- [x] Tool rows show durations; the summary shows the turn's total.
- [x] A failed or stopped turn marks the running tool and names it.
- [ ] **Show thinking** in Settings hides and restores the blocks.
- [ ] `docs/ui/chat.md` and `docs/design.md` describe the result; `pnpm check`
      passes.
