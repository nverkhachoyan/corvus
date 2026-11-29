# Plan: restructure `apps/web`

> **Done** (Milestone 4, 2026-11-28). Kept for history; the decisions live in
> [ADR-0004](../adrs/0004-web-app-structure.md) and the current structure in
> [design.md](../design.md#web). The [click list](#click-list-pick-what-the-commit-touched)
> is still a useful manual regression pass.

Working plan for the web restructure the author approved on 2026-11-28.
Background and the reasons behind each choice:
[research/web-architecture.md](../research/web-architecture.md).

## Fixed decisions

- **Server data:** TanStack Query 5. One key factory (`api/keys.ts`, `as const`
  arrays, no enums) and named hooks per resource. Client defaults:
  `networkMode: 'always'`, `retry: false`, `refetchOnWindowFocus: false`,
  except status and threads, which refetch when the tab is shown again.
  Polling pauses in hidden tabs (TanStack's default). The author approved this
  change.
- **Streaming:** turn state is a union (`idle | running | done | failed |
  stopped`), updated by a pure reducer over `TurnStreamEvent`, wrapped in a
  `useTurn` hook. Finished messages are written into the thread's cache entry.
  Thread detail uses `staleTime: Infinity` and is invalidated only after a turn.
- **UI state:** zustand 5, one store per concern (`route`, `layout`,
  `dialogs`, `confirm`, `draft`). Actions check media queries when called. The
  localStorage keys and values stay the same (`corvus.panel`, `corvus.rail`,
  `corvus.railWidth`, `corvus.panelWidth`, `corvus.fileWrap`,
  `corvus.markdownView`, `corvus.theme`). Write them by hand, not with
  `persist`.
- **Routing:** keep the hash routes (`#/chat/:id`, `#/review/:id`,
  `#/sources`). Expose them as an external store (`useRoute`, `navigate`).
- **Styles:** plain CSS, one file per feature next to its components, imported
  by them. Each element's breakpoint, `(pointer: coarse)` and `(hover: hover)`
  rules sit right after its base rule. State goes through `data-*` attributes.
  Layers: `@layer tokens, base, primitives, features;`. The reduced-motion rule
  stays unlayered. No Tailwind and no CSS Modules.
- **Tests:** two Vitest projects. `unit` runs in Node (`*.test.ts`).
  `browser` runs Playwright Chromium (`*.browser.test.tsx`) and is only for
  layout, focus, pointer and wired components. Logic gets a `*.logic.ts` with
  a unit test beside it. A typed fake `fetch` (no MSW).
- **Not adding:** TanStack Router, Tailwind, CSS Modules, MSW, assistant-ui,
  react-resizable-panels.

## Rules for every commit

- Work on `main` in the main checkout. One concern per commit, using
  Conventional Commits. No AI attribution lines. Don't push.
- Behavior and visuals stay the same, unless this plan says otherwise.
- `pnpm check` passes and `pnpm --filter @corvus/web build` passes.
- Commits that touch CSS or move markup: the style snapshot diff is empty
  (see below).
- Update `docs/ui.md` and `docs/design.md` wherever they name a file or
  structure that moved.
- Tick this plan's box, and the roadmap item once its phase is finished.
- Tell the author what to click (see the click list).
- Bugs and ideas go in the summary or `docs/parking-lot.md`, never into a
  refactor commit.
- Never `git stash` in this checkout. Do file moves in one scripted step,
  so the author's 5173 dev server is broken for a moment at most.

## Verification harness (scratchpad, not committed)

- [x] Copy the database with `VACUUM INTO` through `node:sqlite` (there is
      no `sqlite3` CLI): `node -e "new (require('node:sqlite').DatabaseSync)('data/corvus.db').exec(\"VACUUM INTO '<scratch>/db/corvus.db'\")"`.
- [x] Start a second API: `CORVUS_DATA_DIR=<scratch>/db node apps/server/src/cli.ts serve --port 4322 --no-web`.
- [x] Start a second Vite on 5174 from a scratch config with its own
      `cacheDir`, proxying `/api` to 4322. Start both with
      `setsid nohup … < /dev/null &`. Stop them by PID, never with `pkill -f`.
- [x] Write a Playwright script that, for each scenario × width (1440, 1000, 390) × theme (light, dark) × pointer (fine; coarse with
      `hasTouch`/`isMobile`), dumps every element's DOM path and computed
      style to a text file. First check that `matchMedia('(pointer: coarse)')`
      really matches.
- [x] Scenarios: empty chat; a chat with answers and ref chips; a streaming
      turn (or the last answer); rail collapsed; panel with Library; panel with
      a file and a selected range; panel drawer open (1000); rail drawer open
      (390); file browser; generate dialog; command palette; shortcuts; Sources;
      quiz cover, question after Check, and results; deck card revealed.
- [x] Take the baseline before commit 7 and again before phase F. Compare
      after each relevant commit with `diff -r` and expect no output. Re-take
      the baseline only on purpose, and say so.

## Phase A: docs and tests before refactoring

- [x] **1** `docs: research notes and plan for the web restructure`
      (`docs/research/web-architecture.md`, this file).
- [x] **2** `docs: ADR-0004 web app structure`
  - [x] ADR-0004 records the fixed decisions above and why. It also states
        that this work is an exception to AGENTS.md's dependency rule.
  - [x] The roadmap gets a "Web restructure" milestone with one agenda item
        per phase (A–G). Done test: the click list passes at 1440, 1000 and
        390px in light and dark, `App.tsx` is under 100 lines, `styles.css`
        is gone, and browser tests cover the shell, chat streaming, study and
        file selection.
  - [x] AGENTS.md gets a short web section: CSS beside its component with
        breakpoints next to the base rule; server data only through
        `api/` query hooks; UI state in `state/` stores; logic in `*.logic.ts`
        with tests.
- [x] **3** `build(web): Vitest browser mode with Playwright`
  - [x] devDeps `@vitest/browser-playwright` (same version as vitest),
        `playwright` (the version whose Chromium matches
        `~/.cache/ms-playwright/chromium-1255`, or run
        `playwright install chromium`), `vitest-browser-react`.
  - [x] `vitest.config.ts` with `unit` and `browser` projects. `pnpm -r test`
        runs both.
  - [x] `test/fakeApi.ts`: a typed router over `fetch` that returns
        `@corvus/shared` DTOs. It can also return a scripted SSE body
        (a `ReadableStream`) and record calls.
  - [x] One smoke test that renders `<App />` against the fake API.
- [x] **4** `test(web): shell layout, shortcuts and Esc`, written against the
      current code
  - [x] ⌘B hides and shows the rail, and the choice survives a remount.
        ⌘\ toggles the panel.
  - [x] At 1000px the panel is a drawer: closed by default; the backdrop and
        Esc close it; focus returns to the toggle.
  - [x] At 390px the rail is a drawer (☰), closed by Esc or the backdrop, and
        by a change of view.
  - [x] Esc order: a dialog first, then the panel drawer, then the rail
        drawer, then the open file.
  - [x] Opening a ref opens the File tab. Changing chats closes it.
- [x] **5** `test(web): chat streaming`
  - [x] Text streams in; tool lines show and collapse to "Used N tools".
  - [x] `done` turns the answer into a stored message with a model tag.
  - [x] A failure shows `Failed: …`; Stop shows `Stopped`.
  - [x] Sending from New chat creates the thread and the URL changes with no
        loading flash.
  - [x] Leaving a running chat and coming back attaches to the same turn.
- [x] **6** `test(web): study flows and file line selection`
  - [x] Quiz: pick, Check, Continue, I don't know, results, Retake missed.
        Keys `1`–`6` and `Enter` work.
  - [x] Deck: reveal with `Space`, then Again or Got it. The end-of-pass list.
  - [x] File view: clicking a line number selects it; Shift+click selects a
        range; "Back to cited lines" works.

## Phase B: folder layout

- [x] **7** `refactor(web): move files into app/ api/ features/ ui/` (moves
      and import paths only, no logic changes)
  - `App.tsx` → `app/`. `api.ts` → `api/client.ts`, `lib/sse.ts` →
    `api/sse.ts`.
  - `features/chat`: ChatView, Composer, ToolCalls.
  - `features/threads`: ThreadList, ThreadMenu.
  - `features/library`: LibraryPanel, GenerateDialog, SidePanel.
  - `features/review`: ReviewView plus `review/*`.
  - `features/files`: FilePanel, FileBrowserDialog, RefChip.
  - `features/sources`: SourcesView, GitStatusLines.
  - `features/palette`: CommandPalette, ShortcutsDialog.
  - `ui/`: Hint, StateLine, ConfirmDialog, ThemeSwitch, Markdown,
    HighlightedCode.
  - `lib/` stays for pure helpers. `router.ts` moves in phase D.

## Phase C: server data

- [x] **8** `build(web): add TanStack Query; status loads and polls through it`
      (`app/queryClient.ts`, `api/keys.ts`, `useStatus`).
- [x] **9** `refactor(web): thread list query and mutations`. The thread list
      polls every 3 s only while a thread is running. Rename and delete use
      optimistic `setQueryData`, and an error triggers a refetch.
- [x] **10** `refactor(web): library query and artifact delete`. The
      new-items dot compares ids in the query result and stays quiet while the
      Library is visible.
- [x] **11** `refactor(web): artifact detail and attempt submit`.
      `useArtifact(id)`; submitting an attempt invalidates the artifact and the
      library.
- [x] **12** `refactor(web): file and folder reads share one cache`.
      `useFile(ref)` and `useDirectory(ref)` serve FilePanel, the RefChip
      preview and FileBrowserDialog. Drop RefChip's module cache. Keep the
      highlighted-lines memo.
- [x] **13** `refactor(web): palette search and Sources actions`. The search
      query is keyed on the debounced text, using the `signal`. Add, re-index
      and remove become mutations, and their pending state replaces
      `busyActions`.
- [x] **14** `refactor(web): thread messages in the cache`.
      `useThreadDetail(id)`. A new thread's entry is seeded before navigating,
      which removes `justCreatedThreadIdRef`. The stream writes `user_message`
      and `assistant_message` into the entry. After `done`, invalidate threads,
      status and artifacts.

## Phase D: UI state

- [x] **15** `refactor(web): route as an external store` (`state/route.ts`:
      `useRoute`, `navigate`, `formatRoute`, `parseHash`; keep its tests). It
      also remembers where Review should return to.
- [x] **16** `build(web): add zustand; rail and panel in a layout store`
      (`state/layout.ts`)
  - [x] State: `railCollapsed`, `railOpen` (drawer), `panelOpen`, `panelTab`,
        `fileRef`, `fileViewRef`, widths.
  - [x] Actions: `toggleRail`, `showPanel`, `openRef`, `closeFile`,
        `onRouteChange`. Each reads the 1100/820 media queries when called.
  - [x] Focus restore lives in the actions, not in App.
  - [x] The 1100/820 query strings live in one place (`app/breakpoints.ts`).
- [x] **17** `refactor(web): one shortcut handler`. `app/useShortcuts.ts`
      registers a single listener once and reads the stores when a key is
      pressed. `escapeAction(state)` in `app/shortcuts.logic.ts` gets a unit
      test.
- [x] **18** `refactor(web): dialog store and confirm()`. `state/dialogs.ts`
      covers the palette, shortcuts, generate and file browser.
      `state/confirm.ts` provides `confirm({ title, description, destructive })`
      returning `Promise<boolean>`. One `app/DialogHost.tsx`. This replaces
      `pendingDelete`, `pendingDeleteThread` and Sources' `pendingRemove`.
- [x] **19** `refactor(web): composer drafts through the store`
      (`state/draft.ts`, `sendToChat(text, { send })`). Drop the
      `draft`/`onDraftConsumed` props.
- [x] **20** `refactor(web): split the shell`. `app/Shell.tsx`, `Rail.tsx`
      and `TopBar.tsx` (including the inline rename). `App.tsx` only sets up
      providers. Views take few props or none.

## Phase E: large components

- [x] **21** `refactor(web): turn reducer and useTurn`
      (`features/chat/turn.logic.ts` with tests: event sequences, failure,
      interruption, a message landing after `done`; `useTurn.ts` handles
      send, attach, stop and detach).
- [x] **22** `refactor(web): model selection out of ChatView`
      (`useModelSelection`: provider, model, effort, fast mode, clamping,
      saved preferences).
- [x] **23** `refactor(web): message components and scroll hook`.
      UserMessage, AssistantMessage, LiveAnswer, ChatEmpty, ArtifactLinks,
      MessageActions. `useStickToBottom` handles the initial jump, following
      within 180px, and a smooth scroll on send. `ChatView` ends up under
      ~200 lines.
- [x] **24** `refactor(web): quiz run reducer and screens`.
      `quizRun.logic.ts` with tests. QuestionScreen, ResultsScreen and
      ReviewItem in their own files. The same for DeckStudy if it helps.
- [x] **25** `refactor(web): FilePanel pieces`. `lineSelection.logic.ts`
      with tests, FileHeader (breadcrumbs and actions), FileBody, DirListing.
      Wrap and markdown-view preferences go through one small helper.
- [x] **26** `refactor(web): Sources form and palette items`.
      `AddSourceForm.tsx`, plus `paletteItems.logic.ts` with tests.

## Phase F: styles (snapshot diff must be empty for every commit)

- [x] **27** `style(web): base sheets in cascade layers`.
      `styles/tokens.css` (both themes), `base.css`, `primitives.css` (btn,
      chips, beads, tooltips, menus), `markdown.css`, `syntax.css`. The rest of
      `styles.css` goes into the `features` layer for now. Audit every
      `(pointer: coarse)` and hover rule that sized a primitive from a feature;
      under layers, a feature rule now beats a primitive rule whatever its
      specificity.
- [x] **28** shell (`app/shell.css`: rail, top bar, workspace, resize
      handles, drawers, backdrops)
- [x] **29** chat (`features/chat/chat.css`: messages, tool calls, streaming,
      ref chips, ref preview)
- [x] **30** composer and model picker
- [x] **31** side panel and library
- [x] **32** file view and file browser
- [x] **33** dialogs: generate, confirm, palette, shortcuts, chat menu
- [x] **34** sources and the state line
- [x] **35** study (cover, question, results, flashcard, landscape)
- [x] **36** `style(web): states as data attributes; remove styles.css`
      (`data-rail="collapsed|drawer-open"`, `data-panel`, `data-view`). Update
      ui.md's token note.

Each of 28–35 is `style(web): move <feature> CSS beside its components`. Move
each base rule together with its breakpoint, touch and hover rules. Leave no
file over ~600 lines.

## Phase G

- [x] **37** `docs: web structure in design.md and ui.md; milestone done`.
      Rewrite the design.md "Web" section (folders, data and state, styles,
      tests). Run the done test by hand and record it in the roadmap.

## Click list (pick what the commit touched)

- Rail: ⌘B hides and shows it; reload remembers. Resize, and double-click to
  reset.
- Panel: ⌘\ toggles it; the dot appears when a quiz is saved while hidden;
  resize.
- 1000px: the panel is a drawer; backdrop, Esc, focus back on the toggle.
- 390px: ☰ rail drawer, the panel full screen, Review with no top bar.
- Esc: dialog, then drawer, then file.
- Chat: send from New chat, streaming, tools, Stop, leave and come back,
  regenerate, edit in composer, model chip popover.
- Refs: hover preview; a click opens the File tab with the range tinted.
  Line-number click and Shift+click, Ask/Quiz/Cards/Copy on the selection,
  Expand to the browser, breadcrumb folders.
- Library: + Quiz / + Flashcards generate dialog (bottom sheet on a phone),
  delete with confirmation.
- Study: quiz cover, then a question, Check, Continue, results, retake missed;
  deck reveal, Again, Got it; reload mid-run resumes.
- ⌘K palette (threads, library, code search), `?` shortcuts.
- Sources: add, re-index, remove with confirmation, Browse.
- Light and dark, plus the system setting.
