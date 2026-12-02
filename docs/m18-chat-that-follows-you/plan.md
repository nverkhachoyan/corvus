# Milestone 18: One Chat That Follows You

## Goal

Give chat one predictable home. The left rail is only what Corvus reads, and
one chat thread follows you around the app: in the centre when it is the work,
beside the work when something else is open.

## Why now

- The same chat list shows up in three places: the rail's **Chats** section,
  the top bar's chat switcher, and the study panel's chat select. The rail's
  copy also makes Sources and Chats compete for height, which is why the rail
  needs a split handle, a remembered split and a one-open-at-a-time rule on
  phones.
- Chat has two surfaces, the Chat view and the study panel's Chat tab, and
  nothing carries a thread between them. If you start in the Chat view and
  follow a book ref into the Reader, the panel shows a different chat. If you
  ask beside the book and want more room, **Open in Chat** opens the thread,
  but coming back to the Reader drops it again.
- Review has no chat beside it, so "why is this answer wrong?" means leaving
  the quiz.

## Plan

### 1. The rail is only sources (`apps/web/src/features/rail/`, `docs/ui.md`)

- Remove the **Chats** section: the heading, the filter, the New chat row,
  the list, the closed-heading pulsing dot, the Sources/Chats split handle and
  its remembered split, and the phone drawer's one-open-at-a-time rule.
- The rail is then the notebook name, **Add source**, **Sources** (taking the
  whole height) and the footer.
- Chats stay one step away everywhere:
  - The top bar's chat switcher on Chat, and its Chats icon button on Review,
    Sources and the Reader. Check that the Reader has it at every width.
  - The `⌘K` palette, which already lists chats.
  - The study panel's chat select.
- The switcher keeps its signal: the pulsing dot while a chat answers in the
  background now shows only there, so check that it shows from every view.

### 2. One companion panel beside every view but Chat (`apps/web/src/features/reader/CompanionPanel.tsx`, `apps/web/src/state/companion.ts`)

- The study panel stops being Reader-only. Beside the Reader **and Review**
  the right panel is the companion: **Chat**, **Notes** (Reader only, where
  it has a book) and **Library** tabs.
- Beside the Chat view the panel stays the Library alone. The centre already
  is the chat, so a second one beside it would be the confusion we're
  removing.
- Review's side chat gets context the way the Reader's does: the quiz or deck
  and the question or card on screen go with each turn, like the Reader's
  place does in M17 (`readingContext`). The agent can then answer "why is B
  wrong?" without being told which question.
- On a phone the panel is already a full screen over the view, so this
  changes nothing there except that Review gains the Chat tab.

### 3. The thread follows you (`state/companion.ts`, chat and reader routes)

- **Centre to side:** when you leave the Chat view for the Reader or Review
  (a book ref, a quiz card, a chapter row, the palette), the companion
  switches to the thread you were in, with the Chat tab showing. A new,
  unsaved chat carries over as a new chat.
- **Side to centre:** the panel's **Open in Chat** becomes **Expand** (the same
  icon button and tooltip pattern). It opens the thread in the Chat view. The
  panel then shows the Library, and the next Reader or Review visit gets the
  thread back by the rule above.
- **Escape hatch:** the companion's **+** still starts a fresh side chat, and
  its select still picks any chat. The following rule only decides which
  thread shows by default; it never overrides a choice you just made in the
  panel.
- One rule, in `companion.ts`: the companion thread is the last thread you had
  open in the Chat view, unless you picked or started one in the panel since.
  Unit-test it as a pure function (`companion.logic.ts`).

### 4. Docs

- `docs/ui.md`: the layout sketch and the rail section without Chats; the
  right panel paragraph with the companion beside Reader and Review.
- `docs/ui/reader.md`: the study panel becomes the companion (Expand, the
  thread rule). `docs/ui/review.md`: the companion beside Review.
- `docs/design.md`: the review context sent with side-chat turns.

## Done test

1. The rail has only Add source, Sources and the footer at desktop width and in
   the phone drawer. Sources fill the height, and there's no split handle.
2. With a chat answering in the background, the pulsing dot shows on the
   switcher (or Chats button) from Chat, Reader, Review and Sources.
3. In the Chat view, ask "Where am I in the book?", then follow a book ref in
   the answer. The Reader opens with the same thread in the companion's Chat
   tab.
4. Press **Expand** in the companion. The thread opens in the Chat view and the
   panel shows the Library. Open a chapter from the rail and the thread is back
   in the companion.
5. Press **+** in the companion, ask something, and move between sections.
   The new side chat stays.
6. Open a quiz in Review, answer a question wrong, and ask the companion "why
   is my answer wrong?". The agent names that question without being told.
7. At 390px: the companion is a full screen over Review with a Chat tab, and
   every chat is reachable from the switcher.
8. `pnpm check` passes.
