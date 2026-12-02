# Milestone 24: Feature Views Polish & CSS Cleanup

## Goal

Finish migrating the remaining feature views (`Home`, `Library` / companion `SidePanel`, `Sources`,
`PDF ingest`, `Review`, `Reader` chrome, and `CommandPalette`) onto shadcn/ui components, prune
legacy hand-written CSS, and update Corvus's architecture and UI docs.

## Why now

- After M21–M23, the foundation, shared overlays/forms, and chat are all on shadcn/ui + AI Elements.
- Finishing the remaining feature views eliminates the split between legacy `.card` / custom tab /
  custom badge styles and Tailwind + shadcn primitives, leaving one coherent UI system.

## Component mapping

| Feature area                                                                | shadcn/ui components to adopt                                                                                                  | Keep custom                                                                                                                                                              |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Companion `SidePanel.tsx` & `LibraryPanel.tsx`                              | `tabs` (Chat / Notes / Library tabs), `card`, `badge` (counts, staleness), `button`, `separator`                               | Resize handle (`lib/resize.ts`) and docked/drawer shell states (`data-panel`).                                                                                           |
| `HomeView.tsx`                                                              | `card`, `button`, `badge`                                                                                                      | Notebook list layout & cover thumbnails (M20).                                                                                                                           |
| `SourcesView.tsx`, `SourceTree.tsx`, `UploadSourcesForm.tsx`                | `card`, `collapsible` (tree folders & book chapters), `badge` (git status `M`/`A`/`D`/`R`/`U`), `button`, `input`              | Lazy tree fetching, watcher beads, and file-in-rail swap (`Rail.tsx`).                                                                                                   |
| `PdfJobView.tsx`, `AddBookForm.tsx`, `ChapterRows.tsx`                      | `card`, `progress` (extraction progress), `badge` (job status), `input`, `button`, `collapsible`                               | Page thumbnail strip & chapter range editor logic (`pdfJob.logic.ts`).                                                                                                   |
| `Review` (`QuestionScreen`, `DeckScreens`, `ResultsScreen`, `StudyChrome`)  | `card`, `radio-group` (quiz choices), `progress` (quiz/deck progress), `badge`, `button`                                       | Keyboard shortcuts (`1`–`6`, `Enter`, `Space`) and study-state logic (`quizRun.logic.ts`).                                                                               |
| `Reader` (`Annotations`, `Aside`, `BlockActions`, `SectionNav`, `BookView`) | `card` (asides, annotation cards), `badge` (tags), `button`, `textarea`, `separator`                                           | Book prose typography (`markdown.css`), block selection/toolbar positioning, and scroll-progress persistence.                                                            |
| `CommandPalette.tsx` & `ShortcutsDialog.tsx`                                | `kbd` (shortcut hints), `dialog` (already M22); evaluate `command` (`cmdk`) with `shouldFilter={false}` for FTS5 + local items | Debounced server FTS5 search and highlighted snippet rendering (`paletteItems.logic.ts`). Keep `Dialog` + custom listbox if `cmdk` fights custom snippet/group ordering. |

## Plan

### 1. Add remaining shadcn components

Run `pnpm dlx shadcn@latest add` for: `card`, `kbd`, `progress`, `tabs` (and `command` if adopted
for `CommandPalette.tsx`).

### 2. Migrate remaining views in small commits

- Companion `SidePanel.tsx` + `LibraryPanel.tsx` (`Tabs`, `Card`, `Badge`).
- `HomeView.tsx` + `SourcesView.tsx` + `SourceTree.tsx` + `PdfJobView.tsx` (`Card`, `Collapsible`,
  `Badge`, `Progress`).
- `Review` (`QuestionScreen`, `DeckScreens`, `ResultsScreen`) (`Card`, `RadioGroup`, `Progress`).
- `Reader` chrome (`Annotations`, `Aside`, `BlockActions`, `SectionNav`) (`Card`, `Badge`,
  `Textarea`, `Button`).
- `CommandPalette.tsx` & `ShortcutsDialog.tsx` (`Kbd`, and `Command` if clean).

### 3. CSS cleanup & docs update

- Remove unused classes from `styles/primitives.css` and feature `*.css` files; keep `tokens.css`,
  `markdown.css`, `syntax.css`, and layout/prose CSS that is cleaner as CSS than utility classes.
- Update `docs/design.md` (Web section), `docs/ui.md`, and `AGENTS.md` (Web rules) to document the
  Tailwind v4 + shadcn/ui (`base-nova` / Base UI) + AI Elements setup and conventions.

## Done test

1. Visual and functional parity across Home, Chat, Reader, Review, Sources, Library, PDF ingest,
   Settings, and Command Palette in both light and dark modes, at desktop and `390px` mobile widths.
2. `styles/primitives.css` contains only Corvus-specific primitives (`.ref-chip`, `.status-bead`).
3. `docs/design.md`, `docs/ui.md`, and `AGENTS.md` accurately describe the new web stack.
4. `pnpm check` passes.
