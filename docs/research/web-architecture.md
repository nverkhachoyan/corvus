# Web front-end architecture: what similar apps do

Research for restructuring `apps/web`, done 2026-11-28. Corvus's shape: a
chat-first workbench with a thread list, streaming agent answers, a side panel
with a file viewer, and study screens built for a phone. One user, one local
server, four routes.

Paths are quoted at the commit that was read, so they can be checked:

| Reference    | Repo                                 | Commit    | Last commit |
| ------------ | ------------------------------------ | --------- | ----------- |
| T3 Code      | github.com/pingdotgg/t3code          | `420314c` | 2026-11-28  |
| LibreChat    | github.com/danny-avila/LibreChat     | `4700c44` | 2026-11-19  |
| Jan          | github.com/janhq/jan                 | `49a84bd` | 2026-11-18  |
| assistant-ui | github.com/assistant-ui/assistant-ui | `43713e9` | 2026-11-28  |

## Where Corvus stands

- `src/App.tsx` (992 lines) owns routing, three fetch/poll loops (status
  every 10 s, threads every 3 s while one runs, artifacts on demand), layout
  state for the rail and panel (docked, collapsed, drawer, widths, focus
  restore), two global keydown listeners, two delete confirmations, five
  dialogs and the whole shell markup. Views get 10–16 props each.
- Each view fetches on its own with the same hand-written pattern
  (`useState` for data, loading and error, an `AbortController` effect):
  `ChatView`, `ReviewView`, `FilePanel`, `RefChip` (with its own module-level
  cache), `CommandPalette`, `SourcesView`. Nothing is shared, so the same file
  is fetched by the hover preview, the panel and the file browser separately.
- `styles.css` (4,958 lines, 64 `@media` blocks) is one global sheet. Rules for
  one element are spread between its section and the 1100/820/coarse blocks at
  the end. `00cb06c` fixed a shipped bug where `.left-rail--collapsed` came
  before `.left-rail`'s `display: flex` at equal specificity. Biome's
  `noDescendingSpecificity` is on but compares selectors only inside the same
  `@media`, so this class of bug is invisible to it.
- Tests cover `src/lib/` only (`refs`, `sse`, `study`, `prefs`, `highlight`,
  `mdx`, `time`, `artifacts`). No component, layout or shortcut has a test.

## 1. T3 Code (closest relative)

**Why:** a web UI over agent CLIs with a thread sidebar, streaming turns, a
right panel with files and diffs, and a phone layout. Same family as Corvus,
built by a team that audits performance. It is far larger (731 components,
three clients, an Effect WebSocket RPC layer), so its patterns need scaling
down.

**Stack** (`apps/web/package.json`): React 19, Vite (via `vite-plus`), Base UI,
TanStack Router, zustand, Effect atoms (`@effect/atom-react`) for server
state, Tailwind 4, Vitest with unit and Playwright browser projects.

### Folder layout

- `src/routes/` holds thin file routes (`_chat.tsx` is the layout route,
  `_chat.$environmentId.$threadId.tsx` a thread). Routes delegate to
  components straight away; `routes/_chat.tsx` is 60 lines.
- `src/components/<feature>/` (`chat/`, `sidebar/`, `files/`, `diffs/`,
  `settings/`) and `src/components/ui/` for primitives. `src/state/` for server
  data, `src/hooks/` for shared hooks, root-level `*Store.ts` files for UI
  stores (`uiStateStore.ts`, `rightPanelStore.ts`, `diffPanelStore.ts`).
- Logic sits beside the component as `X.logic.ts` with `X.logic.test.ts`, and
  browser tests as `X.browser.test.tsx`: `components/chat/MessagesTimeline.tsx`,
  `MessagesTimeline.logic.ts`, `MessagesTimeline.logic.test.ts`,
  `MessagesTimeline.browser.test.tsx`.

### State

- **Server data** lives in Effect atoms behind one small adapter that every
  view uses, `state/query.ts`:

  ```ts
  export interface EnvironmentQueryView<A, E = unknown> {
    readonly data: A | null;
    readonly error: string | null;
    readonly isPending: boolean;
    readonly refresh: () => void;
    ...
  }
  ```

  Named hooks wrap it per resource (`state/queries.ts`: `useThreadSearch`,
  `useProjectContentSearch`, `useCheckpointDiff`). The idea to copy is the
  shape (one cache, named hooks, one error formatter), not Effect itself.
- **UI state** is zustand, one store per concern. `uiStateStore.ts` persists
  sidebar ordering and expansion under one versioned key
  (`t3code:ui-state:v1`) with sanitising on read; `rightPanelStore.ts` (1,528
  lines) holds every panel surface as a discriminated union:

  ```ts
  export type RightPanelSurface =
    | { id: `browser:${string}`; kind: "preview"; resourceId: string }
    | { id: "diff"; kind: "diff" }
    ...
  ```

- **The sidebar's open state is an external store**, not React state, "so
  shortcuts can toggle it at event time" (`components/ui/sidebar.tsx:161`). It
  keeps desktop `open` and phone `openMobile` apart, checks the media query at
  call time, and moves focus out before collapsing:

  ```ts
  toggle: () => (isMobileViewport() ? setOpenMobile(!state.openMobile) : setOpen(!state.open)),
  ```

  `sidebarState.ts` reduces both to one `expanded | collapsed` that CSS reads
  from `data-sidebar-state`. This is the exact problem App.tsx solves with
  six `useState`s, three refs and `requestAnimationFrame` focus calls.
- **Confirmations are imperative.** `confirmDialog.ts` keeps a queue outside
  React and one `ConfirmDialogHost` in the root route renders it, so any code
  can `await` a confirmation instead of each parent holding a `pendingDelete`
  state.
- **Shortcuts** go through one dispatcher (`shortcuts/dispatcher.ts`) with
  scopes that register handlers and guards read "at event time"; the newest
  scope wins, and confirmations block commands. Far more than Corvus needs,
  but the two rules carry over: one listener, state read when the key is
  pressed rather than captured in effect dependencies.

### Routing

TanStack Router with file routes and generated `routeTree.gen.ts`
(`router.ts`), `createBrowserHistory()` on the web and `createHashHistory()`
in Electron (`appInit.tsx:267`). Worth it at 40+ routes with auth gates in
`beforeLoad`; Corvus has four.

### Styling

Tailwind classes in the component that renders the element. The rule that
matters (`docs/internals/10_web-ui.md`): global CSS "is only for what classes
on the owning component can't express: generated Markdown or imperative DOM,
… animations, runtime theme variables". `components/ui` exports own their
look and callers may not restyle them (`shadcn/no-restyle`). State reaches CSS
through `data-*` attributes.

### Testing

Two Vitest projects in `apps/web/vite.config.ts`: `unit` (Node,
`src/**/*.test.{ts,tsx}`) and `browser` (Playwright Chromium,
`src/**/*.browser.test.{ts,tsx}`). `docs/internals/15_testing.md`:

> Write a browser test only for behavior that needs a real browser: layout
> and scrolling, focus and pointer input, real workers, or a component wired
> to its hooks. Logic a component calls gets a unit test beside it
> (`*.logic.test.ts`).

A browser test reads like a user (`components/chat/MessageCopyButton.browser.test.tsx`):

```tsx
await using screen = await render(<MessageCopyButton text="A message to copy" />)
const copy = screen.getByRole('button', { name: 'Copy message' })
await copy.click()
await expect.element(page.getByText('Failed to copy text to the clipboard.')).toBeVisible()
```

### Copy / skip

| Copy                                                                    | Skip                                                 |
| ----------------------------------------------------------------------- | ---------------------------------------------------- |
| Feature folders plus a `ui/` folder for primitives                      | Effect atoms and the RPC layer                       |
| One query adapter with named per-resource hooks                         | TanStack Router and generated route trees (4 routes) |
| zustand store per UI concern; panel surface as a union                  | Tailwind rewrite (see below)                         |
| Sidebar/panel state readable at event time; media query read at call    | Command dispatcher with scopes and keybinding config |
| `confirm()` + one host                                                  | React Compiler lint rules, i18n, `useStableCallback` |
| Logic beside the component, unit-tested; browser tests for layout/focus | Disposable `render` helper (the stock one is enough) |
| State as `data-*` attributes for CSS                                    |                                                      |

## 2. LibreChat

**Why:** the most widely used open-source chat client with a React + Vite
front end (`client/`), a conversation sidebar, SSE streaming, a side panel for
artifacts, and a mobile layout. It shows TanStack Query driving exactly our
kind of data: lists, a running conversation, and a stream that lands in the
cache.

**Stack** (`client/package.json`): React 18, Vite, `react-router-dom` 7,
`@tanstack/react-query` 4, Recoil and Jotai (both, 350 and 220 importing
files), Tailwind 4, Jest with Testing Library.

### Data fetching

- Fetch functions live apart from hooks, in a shared package
  (`packages/data-provider/src/data-service.ts`), with keys in one enum
  (`packages/data-provider/src/keys.ts`: `QueryKeys.messages`,
  `QueryKeys.conversation`, …). Hooks are grouped per resource under
  `client/src/data-provider/<Resource>/{queries,mutations}.ts`.
- Polling depends on the data, which is what Corvus's 3-second "refresh
  threads while one runs" loop wants (`client/src/data-provider/queries.ts:151`):

  ```ts
  staleTime: RUNNING_CONVERSATION_REFRESH_MS,
  refetchInterval: (data) =>
    data === null ? RUNNING_CONVERSATION_MISSING_RETRY_MS : RUNNING_CONVERSATION_REFRESH_MS,
  refetchOnWindowFocus: false,
  ```

- The client is local, so the browser's online flag is ignored
  (`client/src/App.jsx:32`): `networkMode: 'always'` for queries and
  mutations, "because localhost is reachable without WiFi". Corvus is reached
  over an SSH tunnel or Tailscale; same reasoning.
- **Streaming writes into the cache.** The SSE handlers seed the conversation
  and its messages optimistically, then update them as events arrive
  (`client/src/hooks/SSE/cache.ts:72-83`):

  ```ts
  queryClient.setQueryData<TConversation>([QueryKeys.conversation, conversationId],
    (current) => current ?? optimisticConversation);
  queryClient.setQueryData<TMessage[]>([QueryKeys.messages, conversationId], optimisticMessages);
  ```

  This replaces Corvus's `justCreatedThreadIdRef` trick: seed the new thread's
  cache entry before navigating and the view never shows a loading state.
- `client/src/data-provider/Messages/queries.ts` (`getStableMessages`) guards
  against a refetch landing mid-stream and dropping the pending assistant
  message. Corvus must avoid the same race; the simple answer is
  `staleTime: Infinity` on thread detail and invalidating only after a turn.

### Copy / skip

| Copy                                                               | Skip                                                             |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| TanStack Query; key factory in one file; fetchers apart from hooks | Two global-state libraries side by side (Recoil + Jotai)         |
| `refetchInterval` as a function of the data                        | `QueryKeys` as a TS `enum` (not erasable syntax; use `as const`) |
| `networkMode: 'always'`                                            | A separate data-provider package (one consumer)                  |
| Stream events update the cache with `setQueryData`                 | Jest (Vitest is already here)                                    |

## 3. Jan

**Why:** an actively maintained desktop/web chat client whose `web-app/` is a
plain React 19 + Vite SPA with a thread list, a resizable left panel, streaming
answers and settings pages. Small enough to read end to end, and a good
example of zustand stores in practice, including where they go wrong.

**Stack** (`web-app/package.json`): React 19, TanStack Router (file routes,
`src/routes/threads/$threadId.tsx`), zustand 5, Tailwind 4,
`react-resizable-panels`, Vitest with jsdom and Testing Library.

### Patterns

- A UI store is a hook named after what it holds, persisted with zustand's
  middleware (`web-app/src/hooks/useLeftPanel.ts`):

  ```ts
  export const useLeftPanel = create<LeftPanelStoreState>()(
    persist((set) => ({
      open: true,
      width: '15rem',
      setLeftPanel: (value) => set({ open: value }),
      ...
    }), { name: localStorageKey.LeftPanel, storage: createJSONStorage(() => backendStorage) }))
  ```

  Small and direct; Corvus's rail and panel store can look like this, but
  should keep its existing keys (`corvus.rail`, `corvus.panel`, …) so saved
  choices survive the change, so it writes them by hand instead of `persist`.
- **Server data in zustand** (`web-app/src/hooks/useThreads.ts`): the thread
  list, loading flags and a separate `threadsHydrated` flag ("means 'the list
  is real', not 'we stopped waiting'") are written by hand. That flag exists
  because there is no query layer; it is what TanStack Query's `status` and
  `isFetching` give for free. Don't copy.
- **One listener per shortcut** (`web-app/src/hooks/useHotkeys.ts`): each
  `useKeyboardShortcut` call adds its own `keydown` listener. Fine at Jan's
  size, but ordering between handlers (Esc closing a drawer before a file) is
  then undefined. Corvus needs one ordered handler.
- **Tests** (`web-app/src/routes/__tests__/logs.test.tsx`) run in jsdom and
  mock the router, i18n and services with `vi.mock` and
  `eslint-disable @typescript-eslint/no-explicit-any`. They check wiring
  rather than behavior, and cannot check widths, focus or media queries, which
  are Corvus's riskiest code.

### Copy / skip

| Copy                                   | Skip                                             |
| -------------------------------------- | ------------------------------------------------ |
| `useX` zustand stores for UI state     | Server data and loading flags in zustand         |
| Route-level tests that render a screen | jsdom + `vi.mock` of everything, `any` in tests  |
|                                        | One `keydown` listener per shortcut              |
|                                        | `react-resizable-panels` (our resize hook works) |

## 4. assistant-ui

**Why:** the most used React library for AI chat UIs. Not an app, but its
primitives and runtime are a careful decomposition of exactly the hard part of
`ChatView`: a streaming thread, its scroll behavior and message states.

### Patterns

- **Runtime apart from markup.** The thread's state (messages, `isRunning`,
  status) lives in a store; markup is composed from small primitives under
  `packages/react/src/primitives/thread/` (`ThreadRoot`, `ThreadViewport`,
  `ThreadMessages`, `ThreadEmpty`, `ThreadIf`) and `primitives/message/`
  (`MessageRoot`, `MessageParts`, `MessageIf`, `MessageError`). Each piece
  reads only the slice it shows.
- **Message status as a discriminated union**
  (`packages/core/src/types/message.ts:498`):

  ```ts
  export type MessageStatus =
    | { readonly type: "running" }
    | { readonly type: "requires-action"; readonly reason: "tool-calls" | "interrupt" }
    | { readonly type: "complete"; readonly reason: "stop" | "unknown" }
    | ...
  ```

  Corvus's `LiveTurn` uses `streaming: boolean` plus
  `terminalStatus: 'failed' | 'interrupted' | null`, which allows impossible
  combinations. A union and a pure reducer over `TurnStreamEvent` make the
  turn testable without rendering.
- **Scrolling is its own hook with named options**
  (`primitives/thread/useThreadViewportAutoScroll.ts`): `autoScroll`,
  `scrollToBottomOnRunStart`, `scrollToBottomOnInitialize`,
  `scrollToBottomOnThreadSwitch`, each documented. `ChatView` does the same
  work in three effects and a `pendingInitialScrollRef`.
- Tests sit beside the source (`MessageRoot.test.tsx`,
  `useThreadViewportAutoScroll.test.tsx`).

### Copy / skip

| Copy                                             | Skip                                                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Turn state as a union, updated by a pure reducer | The library itself: its runtime would own threads and turns, and Corvus's detach/attach to server-side turns doesn't map onto it |
| A stick-to-bottom hook with named behaviors      | Primitive-per-element granularity (too fine for one app)                                                                         |
| Message rendering split into small components    |                                                                                                                                  |

## Cross-cutting conclusions

1. **Server data needs one cache.** T3 (atoms), LibreChat (TanStack Query)
   and assistant-ui (runtime store) all keep fetched data out of component
   state. Jan, which doesn't, has hand-written `isLoading`/`hydrated` flags,
   the same as Corvus's three triplets in App.tsx. TanStack Query is the
   standard choice for REST plus SSE, and it fits Corvus's polling and
   streaming needs directly.
2. **UI state belongs in small stores that can be read at event time.** T3
   and Jan both use zustand for it, and T3 built its sidebar on an external
   store for this very reason. Corvus's rail, panel and dialogs are the same
   problem.
3. **Every reference styles in or beside the component; all four use
   Tailwind.** The structural benefit is that a component's base rule, its
   breakpoints and its states live together, so nothing far down the sheet
   can override them. Corvus can get that benefit without rewriting 5,000
   lines of documented, token-based CSS: CSS files beside their components,
   breakpoint and touch rules next to the base rule, state through `data-*`
   attributes, and cascade layers so precedence between files comes from a
   declared order instead of whichever module happened to import first.
4. **Test logic in Node and behavior in a real browser.** T3's split fits
   Corvus's risk: the shell's width-dependent drawers, focus restore and Esc
   order need real media queries and focus, which jsdom fakes.
5. **Routing is not the problem.** Corvus's four hash routes work over SSH
   tunnels and Tailscale and keep old links valid. What hurts is that only
   App can read the route, which a small external store fixes.
