# ADR-0009: TanStack Router for the web app's routes

**Status:** Accepted; the code-based route tree superseded by [ADR-0011](0011-file-based-routes.md)

**Date:** 2026-11-29

## Context

[ADR-0004](0004-web-app-structure.md) kept the hash routes in a hand-written
external store (`state/route.ts`) and listed TanStack Router under "Not
adding". Since then the Reader added a fifth route with three optional
segments (`#/read/:guide/:section/L12-20`), and the store hand-parses and
hand-encodes every one of them. The author asked for TanStack Router.

## Decision

- Add `@tanstack/react-router` to `apps/web` with a **code-based** route tree
  in `app/router.tsx`: no file routes, no Vite plugin, no generated
  `routeTree.gen.ts`.
- **Hash history** (`createHashHistory`), so every URL stays the same:
  `#/chat/:id`, `#/review/:id`, `#/sources`,
  `#/read/:guide[/:section[/Lx-y]]`. It still needs no server rewrites over SSH
  tunnels and Tailscale.
- `Shell` is the root route's component and renders the view through
  `<Outlet />`. Chat is one route with an optional thread
  (`chat/{-$threadId}`) and the Reader one route with optional section and
  lines, so starting a thread mid-turn or paging through a guide does not
  remount the view. `#/` and unknown paths redirect to `#/chat`.
- `state/route.ts` keeps its API (`Route`, `useRoute`, `getRoute`, `navigate`,
  `leaveReview`, `formatRoute`) as a typed adapter over the router, so stores,
  shortcuts and handlers outside React still read and change the route. App
  binds the router to it in an effect.

This supersedes ADR-0004's routing bullet and its "Not adding: TanStack
Router".

## Consequences

- The router owns history, matching and param encoding; the hand-written hash
  parser is gone.
- Routes, params and `navigate` targets are type-checked through the router's
  `Register`.
- Loaders, search params and per-route code splitting are available if a
  later feature needs them; none is used yet.
- One more runtime dependency in `apps/web`.
