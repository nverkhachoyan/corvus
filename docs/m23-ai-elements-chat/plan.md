# Milestone 23: AI Elements in Chat

## Goal

Adopt **Vercel AI Elements** (`@ai-elements`) across Corvus's chat surface (`apps/web/src/features/chat/`)
where they genuinely improve the chat UX and reduce custom plumbing, adapted cleanly to Base UI
primitives and Corvus's own SSE turn model.

## Why now

- Chat is Corvus's core interaction loop (both full-screen and embedded in the companion beside the
  Reader and Review).
- AI Elements provides battle-tested, composable shadcn patterns for auto-scrolling conversations,
  message rows/actions, prompt input, suggestion chips, tool-call inspectors, and streaming shimmer
  indicators — all as owned source code in `src/components/ai-elements/`.

## What to adopt vs. keep custom

### Adopt from AI Elements

| AI Element                                                                                                          | Replaces in `features/chat/`                                                   | Adaptation notes                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversation` (`Conversation`, `ConversationContent`, `ConversationScrollButton`, `ConversationEmptyState`)        | `.chat-scroll`, `useStickToBottom.ts` in `ChatView.tsx`                        | Uses `use-stick-to-bottom`; adds a floating scroll-to-bottom button when scrolled up. Verify frame-growth stickiness and wheel/touch scroll over embedded explorers (`explorerScroll.browser.test.tsx` in Chromium & Firefox).                                                                     |
| `message` (`Message`, `MessageContent`, `MessageActions`, `MessageAction`)                                          | `.message-row`, `.message-card`, `UserMessage.tsx`, `MessageActions.tsx`       | Keep `AnswerCard`'s single-key live-to-stored handoff (`keys.live` → `keys.stored`) so built explorers never reload when a turn finishes.                                                                                                                                                          |
| `prompt-input` (`PromptInput`, `PromptInputTextarea`, `PromptInputFooter`, `PromptInputTools`, `PromptInputSubmit`) | Hand-rolled form, auto-resize textarea, and send/stop button in `Composer.tsx` | Compose Corvus's passage context chips (`ChatContext[]`) in the header/attachments slot and Corvus's `ModelPicker` (shadcn `Popover` + `ModelFields`) in `PromptInputTools`. Preserve `focusOnMount={false}` for embedded companion chats and `(pointer: fine)` focus behavior.                    |
| `suggestion` (`Suggestions`, `Suggestion`)                                                                          | `.prompt-list` / `.prompt-chip` in `ChatEmpty.tsx`                             | Works for both current empty-chat prompts and M20's Notebook Home suggestion chips.                                                                                                                                                                                                                |
| `tool` (`Tool`, `ToolHeader`, `ToolContent`, `ToolInput`, `ToolOutput`)                                             | `ToolCalls.tsx`                                                                | Decouple from AI SDK's `ToolUIPart` type; map Corvus's `ChatEvent` (`tool_call`, `tool_result`, `tool_input`) to `Tool` states (`input-streaming`, `input-available`, `output-available`, `output-error`) while keeping Corvus's concise `formatToolCall` labels (`search "…"`, `read sysprog:…`). |
| `shimmer` (`Shimmer`)                                                                                               | `.streaming-indicator` / `.streaming-dot` in `AssistantMessage.tsx`            | Used for `"Thinking…"` and `"Writing the explorer…"` status lines; ensure `prefers-reduced-motion` falls back to static text.                                                                                                                                                                      |

### Keep custom (do not replace with AI Elements)

- **`ui/Markdown.tsx` & `features/explorer/ExplorerFrame.tsx` (`AnswerBody`)**: Do **not** swap for
  AI Elements' `MessageResponse` / `Streamdown`. Corvus's Markdown pipeline handles `remarkBook`,
  `remarkLineAnchors`, inline `RefChip` injection across text/code/links, book figure resolution,
  and interleaving sandboxed `ExplorerFrame`s at exact character offsets (`tool_call.at`).
- **`ModelFields.tsx`**: Shared across Composer, Settings, and NotebookModelDialog with Corvus's
  `provider + model + effort + fastMode` + fallback notice + notebook-default action. Built with
  shadcn `Popover` + `RadioGroup` + `Switch` (M22), not AI Elements' `ModelSelector`.
- **`SourceTree.tsx`**: Keep custom (lazy folders, git status, book chapters, watcher beads); do
  not use AI Elements' `FileTree`.
- **Do not install unused AI Elements**: skip `reasoning`, `checkpoint`, `confirmation`, `queue`,
  `terminal`, `test-results`, `stack-trace`, `subagent`, `plan`, and `sources` (inline `RefChip`s
  remain Corvus's citation UX).

## Plan

### 1. Install & adapt AI Elements for Base UI

- Install via shadcn CLI into `src/components/ai-elements/`:
  `conversation`, `message`, `prompt-input`, `suggestion`, `tool`, `shimmer`.
- Audit each installed file for:
  1. **Base UI compatibility**: convert any Radix-style `asChild` prop on `Button` / `CollapsibleTrigger` /
     `TooltipTrigger` to Base UI's `render` prop pattern (`base-nova`).
  2. **No `ai` SDK runtime dependency**: strip or replace any `import type { ... } from 'ai'`
     (e.g., `ToolUIPart`, `ChatStatus`, `UIMessage`) with small local union types so `apps/web`
     does not pull in the Vercel AI SDK.
  3. **Strict TypeScript & Biome**: ensure zero `any`, no unsafe casts, and clean `biome check .`.

### 2. Migrate `ChatView.tsx`, `UserMessage.tsx`, `AssistantMessage.tsx`, `MessageActions.tsx`

- Wrap the message list in `Conversation` / `ConversationContent` + `ConversationScrollButton`.
- Migrate `UserMessage`, `AnswerCard`, and `MessageActions` to `Message` / `MessageContent` /
  `MessageActions` / `MessageAction`, keeping `AnswerBody` and `ArtifactLinks` inside
  `MessageContent` and keeping the `AnswerCard` key continuity invariant intact.
- Replace `.streaming-indicator` with `Shimmer`.
- Remove `useStickToBottom.ts` once `Conversation` passes all streaming and explorer-growth tests.

### 3. Migrate `ToolCalls.tsx`, `Composer.tsx`, and `ChatEmpty.tsx`

- Upgrade `ToolCalls.tsx` to use AI Elements `Tool` (`ToolHeader`, `ToolContent`, `ToolInput`,
  `ToolOutput`) with collapsible input/output inspection and clear live/completed/error states.
- Migrate `Composer.tsx` onto `PromptInput` primitives while keeping passage context chips,
  `ModelPicker`, draft editing, and `Enter` / `Shift+Enter` / IME (`isComposing`) handling.
- Migrate `ChatEmpty.tsx` suggestion chips to `Suggestions` / `Suggestion`.
- Prune obsolete styles from `chat.css` and `composer.css`.

## Done test

1. Full-screen chat and embedded companion chat (beside Reader and Review) stream turns, keep
   explorers mounted across turn completion, auto-scroll on new tokens and explorer growth, and
   show the scroll-to-bottom button when scrolled up.
2. Explorer wheel and touch scrolling still pass to the chat container (`explorerScroll.browser.test.tsx`
   passes in both Chromium and Firefox).
3. Tool calls show live progress, collapse cleanly when finished, and expand to show formatted
   inputs/results and error states.
4. `chat.browser.test.tsx`, `studyWorkspace.browser.test.tsx`, and `pnpm check` pass.
