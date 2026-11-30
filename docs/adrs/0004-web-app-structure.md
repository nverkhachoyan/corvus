# ADR-0004: Web app structure

**Status:** Accepted; routing superseded by [ADR-0009](0009-tanstack-router.md)

**Date:** 2026-11-28

## Context

`apps/web` grew into a single 992-line `App.tsx`, a 4,958-line global
`styles.css`, and hand-written `useState` + `AbortController` fetch loops
duplicated across every view. Nothing shares a server-data cache, layout state
and focus restoration live across React refs and effects that shortcuts cannot
read at event time, and rules for one element are split across global sections
and late `@media` blocks where selector order can silently break visibility
(as in `00cb06c`). Tests cover `src/lib/` only; none exercise real layout,
media queries, focus, or streaming.

Research across T3 Code, LibreChat, Jan and assistant-ui
([docs/research/web-architecture.md](../research/web-architecture.md)) points to
a small set of conventions that solve these specific failure modes without
adopting heavy frameworks.

## Decision

Restructure `apps/web` around feature folders (`app/`, `api/`, `state/`,
`features/`, `ui/`, `lib/`) with the following settled choices:

- **Server data:** TanStack Query 5 with one key factory (`api/keys.ts`,
  `as const` arrays, no TypeScript enums) and named hooks per resource. Client
  defaults are `networkMode: 'always'` (Corvus is local, over SSH or Tailscale),
  `retry: false`, and `refetchOnWindowFocus: false`, except status and threads,
  which refetch when the tab is shown again. Polling pauses in hidden tabs
  (TanStack Query's default).
- **Streaming:** Turn state is a discriminated union
  (`idle | running | done | failed | stopped`) updated by a pure reducer over
  `TurnStreamEvent` and wrapped in `useTurn`. Finished messages are written into
  the thread's query cache entry; thread detail uses `staleTime: Infinity` and
  is invalidated only after a turn finishes.
- **UI state:** zustand 5 with one store per concern (`layout`, `dialogs`,
  `confirm`, `draft`), readable at event time by a single global shortcut
  handler. Actions read media queries when called. Existing `localStorage` keys
  and values (`corvus.panel`, `corvus.rail`, `corvus.railWidth`,
  `corvus.panelWidth`, `corvus.fileWrap`, `corvus.markdownView`, `corvus.theme`)
  are preserved by writing them directly instead of using `persist`.
- **Routing:** Keep the four hash routes (`#/chat/:id`, `#/review/:id`,
  `#/sources`), exposed through a small external store (`state/route.ts`:
  `useRoute`, `navigate`) that also remembers where Review returns to.
- **Styles:** Plain CSS, one file per feature beside its components and imported
  by them, with each element's breakpoint, `(pointer: coarse)`, and
  `(hover: hover)` rules placed immediately after its base rule. State reaches
  CSS through `data-*` attributes. Cascade layers
  (`@layer tokens, base, primitives, features;`) give deterministic precedence
  across files; the `prefers-reduced-motion` rule stays unlayered.
- **Tests:** Two Vitest projects: `unit` in Node (`*.test.ts`) for pure logic
  extracted into `*.logic.ts` beside components, and `browser` in Playwright
  Chromium (`*.browser.test.tsx`) for layout, focus, pointer input and wired
  components against a typed fake `fetch`.
- **Not adding:** TanStack Router, Tailwind, CSS Modules, MSW, assistant-ui, or
  react-resizable-panels.

This milestone is an explicit exception to `AGENTS.md`'s rule against adding
dependencies: `@tanstack/react-query`, `zustand`, `@vitest/browser-playwright`,
`playwright`, and `vitest-browser-react` are added to `apps/web` only.

## Consequences

- Server caches, polling, and invalidation have one owner instead of per-view
  fetch effects; file and folder reads are shared across RefChip, FilePanel, and
  FileBrowserDialog.
- Polling pauses while the tab is hidden rather than continuing in the
  background, and status/threads refresh on return.
- UI stores, shortcuts, and imperative `confirm()` remove prop drilling and let
  `App.tsx` shrink to provider wiring.
- Cascade layers prevent cross-file import order bugs, and co-located breakpoint
  rules prevent descending-order overrides like `00cb06c`.
- Browser tests run against real Chromium, so layout, media queries, focus
  restoration, and keyboard flows are verified automatically in `pnpm check`.
