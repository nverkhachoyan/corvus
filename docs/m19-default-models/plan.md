# Milestone 19: Default Models and Settings

## Goal

You choose which agent Corvus uses once, globally, and override it per
notebook if you want. Every device and every server job follows the same
choice. A small **Settings** dialog holds the global default and the theme.

## Why now

- The composer remembers the last provider in the browser's local storage, so
  it's per device. Pick Grok on the laptop and the phone still opens on
  whatever it had. Trying another provider for one question also quietly
  changes the default for every new chat afterwards.
- The server never sees the choice. Jobs that pick a provider by themselves
  can't follow it: the fix view's **Ask the agent** reads the browser's
  preference, and M20's notebook overview would have nothing to go on.
- Different notebooks suit different agents (Gemini for a PDF-heavy book
  notebook, Claude Code for a repo), and today the only way to switch is by
  hand on every new chat.

## Plan

### 1. One model choice and one resolution order (`packages/shared`, `apps/server/src/settings.ts`)

- A **model choice** is the full set the composer's chip holds: provider,
  model, effort and fast mode.
- Resolution, used by the web app and the server alike:
  > the chat's own choice → the notebook's default → the global default →
  > the first installed provider (with its default model)
- A choice is clamped against what is installed, as `resolvePrefsForProvider`
  does today. A provider that's gone falls to the next level. A model or
  effort the provider no longer offers falls to that provider's default.
- Put it in one pure function with unit tests, shared by both sides.

### 2. Storage and API (migration, `apps/server/src/http/`)

- A `settings` table (key, JSON value) holds `defaultModel`. A nullable
  `default_model_json` column on `notebooks` holds the override.
- `GET` and `PUT /api/settings` read and write the global default.
  `PATCH /api/notebooks/:id` takes `defaultModel` (or `null` to inherit).
- `/api/status` returns the resolved default for the notebook, with the level
  it came from and any fallback, so the UI can say "Grok isn't installed ·
  using Claude Code".
- On first run after the migration, nothing is set, which resolves exactly as
  today (the first installed provider).

### 3. The Settings dialog (`apps/web/src/features/settings/`)

- A gear button in the rail footer replaces the theme switch. The home page's
  bar gets the same gear in place of its theme switch.
- The dialog (a bottom sheet below 820px), titled "Settings", has two groups:
  - **Default model:** the composer chip's picker (Provider, Model, Effort,
    Fast mode). A muted line notes a fallback when the saved choice isn't
    installed.
  - **Theme:** System, Light, Dark. It stays per browser, as today, since
    each device can want its own.
- `docs/ui.md`'s "Not in the UI" says no settings pages. This one dialog is
  the deliberate exception; reword that line to "no settings pages beyond the
  one Settings dialog".

### 4. The notebook's default (`apps/web/src/features/home/`)

- **Default model…** in the notebook's `⋯` (the home page's row menu, and
  M20's header menu) opens the same picker with **Use global default
  (Claude Code · Opus 5.5)** first, so it says what it inherits.
- A notebook with an override says so in the composer's chip popover:
  "Notebook default: Gemini · 2.5 Pro".

### 5. The composer only changes its chat (`apps/web/src/features/chat/`, `apps/web/src/lib/prefs.ts`)

- A new chat starts on the resolved default.
- Changing the chip changes only the current chat. The provider stops being
  sticky through local storage, and the `corvus.prefs.*` keys are dropped.
  The first time the app loads after this change, if they hold a value and
  nothing is set on the server, it moves into the global default once, so
  nobody loses their pick.
- The popover gets a quiet last item, **Make this the notebook default**,
  for when you do want it to stick.

### 6. Server jobs follow the same order

- The fix view's **Ask the agent** and M20's overview resolve the notebook's
  default on the server. When the job needs a capability the default lacks
  (`complete()`, images), they fall back to the first available provider that
  has it.
- The PDF upload page's provider select starts on the default when it takes
  images.

### 7. Docs

- `docs/design.md`: Configuration (the resolution order, `settings`, the
  notebook column), and the server jobs' choice.
- `docs/ui.md`: the rail footer's gear, and the Settings dialog in the list of
  views. `docs/ui/chat.md`: the chip changes only its chat, and "Make this the
  notebook default". `docs/ui/home.md`: the gear, and Default model… in the
  row menu.

## Notes for the build

- This milestone adds a migration. Before the file goes into
  `apps/server/src/store/migrations/`, check `ss -ltnp | grep 4321`, back up
  with `VACUUM INTO` under `data/backups/`, and get the author's go-ahead.
  Test it on a database copy first.

## Done test

1. Set the global default to Grok in Settings on the laptop. A new chat on the
   phone starts on Grok.
2. Give `Metamorphosiz by Franz Kafka` a Gemini default. New chats there start
   on Gemini, and new chats in `My notebook` start on Grok. Clear it ("Use
   global default") and they start on Grok.
3. Switch one chat to Claude Code. The next new chat still starts on the
   default. "Make this the notebook default" makes it stick for that notebook
   only.
4. Make the default a provider that isn't installed (or rename its CLI). New
   chats start on the first installed one, and Settings says why.
5. With a Codex default, **Ask the agent** in the fix view uses a provider
   that takes images, without an error.
6. The theme switch lives only in Settings, works at 390px, and the theme
   stays per browser.
7. A browser that had `corvus.prefs.provider` set before the change has that
   pick as the global default afterwards.
8. `pnpm check` passes.
