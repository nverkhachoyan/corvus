---
name: hybrid-delegation
description: >-
  Flagship-to-cheap-worker delegation workflow. Use when a flagship model
  plans, delegates scoped research, bug fixes, tests, or feature slices to a
  cheaper open-weight or flash model (e.g. DeepSeek V4.1 Flash), and reviews
  the resulting diff.
---

# Hybrid Delegation Workflow

Use a flagship model as **Architect + Reviewer** and a cheaper model (such as
DeepSeek V4.1 Flash) as **Scout + Implementer** to keep costs low without
paying a flagship cleanup tax.

## Division of labor

| Delegate to cheap worker | Keep on the flagship |
| --- | --- |
| Codebase scouting and call-site tracing | Architecture and ambiguous scoping |
| Well-specified bug fixes with a clear repro | Deep root-cause debugging (symptom far from cause) |
| Unit tests, mechanical refactors, docs updates | Cross-cutting invariants (migrations, bundle budgets) |
| Bounded feature slices with an explicit spec | Reading diffs, catching subtle bugs, landing PRs |

Skip delegation when a change is trivial (a few lines you can edit directly in
one turn) or when the task is too ambiguous to specify cleanly.

## Worker defaults

- **Model & reasoning:** Use the requested cheap worker model (never silently
  switch if it is unavailable). Default to **low** reasoning/thinking for
  scoped implementation, **off/minimal** for pure read-only scouting, and
  **high** only for trickier multi-file logic.
- **Isolation:** Run read-only research in the shared checkout; run any
  file-editing task in an isolated worktree or branch so a bad run is easy to
  inspect or discard without dirtying the working tree.

## Step 1: Prepare a high-signal brief

The quality of the brief is the main lever for zero-cleanup runs. Before
delegating an edit:

1. **Read the target files and their existing test harness first.** Spot subtle
   constraints (early-exit assertions, fake CLI stubs, state files, ordering
   assumptions) that a fresh worker without parent context would otherwise miss.
2. **Write a crisp brief** containing:
   - **Exact files to modify** (and any files not to touch).
   - **Concrete requirements and edge cases** (every acceptance criterion, plus
     the subtle gotchas you just spotted).
   - **Relevant repo invariants only** (e.g. minimal comments, strict erasable
     TS with `.ts` extensions, Biome formatting, Base UI `render` prop for web,
     `indexes.test.ts` fixtures for new routes/tools).
   - **Exact verification commands** to run before finishing: targeted test
     command first, then `pnpm check` (plus `shellcheck` for shell scripts).
   - **Checkout hygiene:** leave changes uncommitted in the isolated checkout
     (unless committing is explicitly requested) and return a concise summary +
     exact commands run and their results.
   - *Note:* if a fresh worktree is missing a workspace package's
     `node_modules`, the worker can run
     `pnpm install --frozen-lockfile --prefer-offline` before `pnpm check`.

## Step 2: Review the diff before landing

Never rely on the worker's summary alone:

1. Inspect `git status --short` and the full `git diff` in the worker's
   checkout.
2. Check for:
   - Subtle edge cases (error paths, stdout vs stderr, cleanup traps, timezone
     or ordering assumptions).
   - Test quality (do the new tests actually exercise the failure mode rather
     than mocking it away?).
   - Scope creep or violation of repo invariants.
3. **Fix small polish yourself** (1–2 lines) rather than burning another
   delegate turn. Only follow up or re-delegate if there is a substantive gap.
4. Once satisfied, commit with a Conventional Commit message, push the branch,
   and open the PR.

## Calibration rule of thumb

Track three signals across runs: worker spend, first-pass `pnpm check` rate,
and flagship cleanup effort. If a task type repeatedly needs more than one
quick flagship fixup pass, tighten the brief—or keep that class of task on the
flagship.
