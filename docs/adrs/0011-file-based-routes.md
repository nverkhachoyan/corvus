# ADR-0011: File-based routes

**Status:** Accepted

**Date:** 2026-11-29

## Context

[ADR-0009](0009-tanstack-router.md) chose TanStack Router with a code-based
route tree in one file, and no Vite plugin or generated route tree. Notebooks
([ADR-0010](0010-notebooks.md)) took that file to six views and five
redirects, and the author expects more routes soon (notebook settings, pages
for single sources and the library, and the like). One hand-wired tree grows
worse with each route, and every view is in the one JavaScript bundle a phone
loads over the tunnel.

## Decision

- Routes are files under `apps/web/src/routes/`, one per route, named the way
  TanStack Router expects (`$param`, `{-$optional}`, `route.tsx` for a layout,
  `$.tsx` for a catch-all, `__root.tsx`).
- `@tanstack/router-plugin` (Vite) generates `src/routeTree.gen.ts`, which is
  committed so type-checking and tests work without a dev server. Biome leaves
  it alone. The plugin runs in `vite.config.ts` and in the browser test
  project, so running either brings it up to date.
- `autoCodeSplitting` is on: each route's component loads with its route.
- `app/router.tsx` keeps only `createAppRouter` (hash history) and the
  `Register` declaration. `state/route.ts` stays the typed adapter that stores,
  shortcuts and handlers outside React use.
- URLs don't change.

This supersedes ADR-0009's code-based route tree; hash history and the
`state/route.ts` adapter stay.

## Consequences

- Adding a route is adding a file; its id, params and links are type-checked
  from the generated tree.
- Views outside the first screen load on demand.
- One more dev dependency in `apps/web`, and a generated file in the repo.
  The generated file uses `@ts-nocheck` and `as any`; it is the one exception
  to the strict-TypeScript rule, and nobody edits it by hand.
- Tests that look for a view right after rendering wait for it, since route
  components now load asynchronously.
