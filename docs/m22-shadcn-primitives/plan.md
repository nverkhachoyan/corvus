# Milestone 22: Core shadcn/ui Primitives & Overlays

## Goal

Replace Corvus's hand-styled `@base-ui/react` wrappers and `styles/primitives.css` controls with
shadcn/ui Base UI components across shared chrome, menus, popovers, dialogs, and form controls.

## Why now

- With M21's foundation in place, migrating the shared primitives first removes duplicated styling
  for buttons, tooltips, dialogs, menus, popovers, selects, radios, switches, and inputs before
  layering AI Elements on top in M23.
- Every primitive here already uses `@base-ui/react` under the hood, so accessibility, focus
  return, and keyboard behavior stay consistent.

## Component mapping

| shadcn/ui component (Base UI)  | Replaces in `apps/web/src/`                                                                                                                                                              | Notes                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `button`                       | `.btn`, `.btn--primary`, `.btn--ghost`, `.btn--danger`, `.btn--stop`, `.btn--icon`, `.btn--sm`                                                                                           | Preserve 40–44px `(pointer: coarse)` touch targets and `(hover: hover)` guards (`docs/ui.md`).                                                                                    |
| `tooltip`                      | `ui/Hint.tsx`, `features/files/RefChip.tsx` tooltip                                                                                                                                      | Keep `Hint` as a thin convenience wrapper over shadcn `Tooltip` (or migrate call sites directly) with a single `TooltipProvider` in `App.tsx`.                                    |
| `alert-dialog`                 | `ui/ConfirmDialog.tsx`                                                                                                                                                                   | Keep `ConfirmDialog` API and `ConfirmHost.tsx` unchanged.                                                                                                                         |
| `dialog`                       | `SettingsDialog`, `NotebookModelDialog`, `AddSourceDialog`, `GenerateDialog`, `ExplorerDialog`, `FileBrowserDialog`, `ShortcutsDialog`, `PinDialog`, `CitationSheet`, `Flags` (fix view) | Add a responsive bottom-sheet variant (`<820px`) for `SettingsDialog`, `AddSourceDialog`, `ThreadSwitcher` (mobile), and `CitationSheet` so mobile behavior matches `docs/ui.md`. |
| `dropdown-menu`                | `ThreadMenu.tsx`, `NotebookMenu.tsx`, `SectionMenu.tsx`                                                                                                                                  | Base UI `Menu` under the hood; preserve destructive item styling and 44px touch rows.                                                                                             |
| `popover`                      | `ThreadSwitcher.tsx` (desktop), `Composer.tsx` `ModelPicker`                                                                                                                             | Preserve `side`/`align` positioning and focus return.                                                                                                                             |
| `select`                       | `AddSourceForm.tsx` source-kind/role selects, companion thread select                                                                                                                    | Base UI `Select`.                                                                                                                                                                 |
| `radio-group`                  | `ModelFields.tsx`, `GenerateDialog.tsx`, `PinDialog.tsx`                                                                                                                                 | Base UI `RadioGroup`; preserve radio description (`aria-describedby`) for model notes.                                                                                            |
| `switch`                       | `ModelFields.tsx` (fast mode), `StudyChrome.tsx`                                                                                                                                         | Base UI `Switch`.                                                                                                                                                                 |
| `collapsible`                  | `AddSourceForm.tsx` (advanced options), `StudyChrome.tsx`                                                                                                                                | Base UI `Collapsible`.                                                                                                                                                            |
| `toggle` / `toggle-group`      | `TopBar.tsx` (rail/panel toggles), `AddSourcePanel.tsx` (source type switcher)                                                                                                           | Base UI `Toggle` / `ToggleGroup`.                                                                                                                                                 |
| `input` / `textarea` / `label` | `.input`, `.textarea` across forms, inline renames, and dialogs                                                                                                                          | Consistent focus rings and error states.                                                                                                                                          |
| `separator`                    | Hairline dividers in menus, popovers, dialogs, and headers                                                                                                                               | Uses `--border` (`--line`).                                                                                                                                                       |

## Plan

### 1. Add shadcn Base UI components

Run `pnpm dlx shadcn@latest add` for:
`alert-dialog`, `collapsible`, `dialog`, `dropdown-menu`, `input`, `label`, `popover`,
`radio-group`, `select`, `switch`, `textarea`, `toggle`, `toggle-group`
(building on `button`, `badge`, `separator`, `tooltip` from M21).

Tune shared touch/hover ergonomics once in `src/components/ui/` (e.g., `(pointer: coarse)` minimum
tap targets and `hover:` guards where appropriate) so every screen inherits Corvus's mobile rules.

### 2. Migrate shared chrome & UI primitives

- `ui/Hint.tsx` → wraps shadcn `Tooltip` / `TooltipTrigger` (`render={children}`) / `TooltipContent`.
- `ui/ConfirmDialog.tsx` → uses shadcn `AlertDialog` + `Button`.
- `app/TopBar.tsx` & `app/Rail.tsx` → shadcn `Button`, `Toggle`, `Separator`.

### 3. Migrate menus, popovers & dialogs

- Menus: `ThreadMenu.tsx`, `NotebookMenu.tsx`, `SectionMenu.tsx` → `DropdownMenu`.
- Popovers: `ThreadSwitcher.tsx`, `ModelPicker` in `Composer.tsx` → `Popover`.
- Dialogs: `SettingsDialog.tsx`, `NotebookModelDialog.tsx`, `AddSourceDialog.tsx`,
  `GenerateDialog.tsx`, `ExplorerDialog.tsx`, `FileBrowserDialog.tsx`, `ShortcutsDialog.tsx`,
  `PinDialog.tsx`, `CitationSheet.tsx`, `Flags.tsx` → `Dialog`.

### 4. Migrate form controls & prune `primitives.css`

- `ModelFields.tsx`, `AddSourceForm.tsx`, `AddSourcePanel.tsx`, `StudyChrome.tsx`,
  `GenerateDialog.tsx`, `PinDialog.tsx` → `Select`, `RadioGroup`, `Switch`, `Collapsible`,
  `ToggleGroup`, `Input`, `Textarea`, `Label`.
- Remove superseded `.btn*`, `.select-*`, `.tooltip-*`, `.menu-*`, `.dialog-backdrop`, `.input`,
  and `.textarea` rules from `styles/primitives.css`. Keep Corvus-specific `.ref-chip` and
  `.status-bead`.

## Done test

1. Every dialog, popover, menu, and alert dialog opens, traps focus, closes on Esc/backdrop, and
   returns focus to its trigger.
2. Mobile (`390px`) bottom sheets (`SettingsDialog`, `AddSourceDialog`, `ThreadSwitcher`) and
   `(pointer: coarse)` 44px tap targets work as specified in `docs/ui.md`.
3. `pnpm check` passes across all unit and Playwright browser tests (`shell`, `settings`,
   `addSource`, `threadSwitcher`, `study`, `book`, `chat`).
