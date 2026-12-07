import './composer-menu.css'
import {
  BookOpen,
  Compass,
  Database,
  Eraser,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  Hash,
  Layers,
  Lightbulb,
  ListChecks,
  NotebookPen,
  Pencil,
  Pin,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  Wrench,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import type { ComposerMenuIconKind } from './composerCatalog.logic.ts'
import {
  type ComposerMenuItem,
  type ComposerMenuSection,
  groupComposerMenuItems,
} from './composerMenu.logic.ts'
import type { ComposerTriggerKind } from './composerTrigger.logic.ts'

export type MentionCategoryTab = 'all' | 'files' | 'sections' | 'sources' | 'tags' | 'tools'

export function renderComposerMenuIcon(kind: ComposerMenuIconKind, size = 14): ReactNode {
  switch (kind) {
    case 'quiz':
      return <ListChecks size={size} aria-hidden="true" />
    case 'flashcards':
      return <Layers size={size} aria-hidden="true" />
    case 'explorer':
      return <Sparkles size={size} aria-hidden="true" />
    case 'explain':
      return <Lightbulb size={size} aria-hidden="true" />
    case 'review':
      return <FileCode2 size={size} aria-hidden="true" />
    case 'summarize':
      return <FileText size={size} aria-hidden="true" />
    case 'study-log':
      return <NotebookPen size={size} aria-hidden="true" />
    case 'pin':
      return <Pin size={size} aria-hidden="true" />
    case 'search':
      return <Search size={size} aria-hidden="true" />
    case 'changes':
      return <GitCommitHorizontal size={size} aria-hidden="true" />
    case 'git':
      return <GitBranch size={size} aria-hidden="true" />
    case 'tag':
      return <Hash size={size} aria-hidden="true" />
    case 'progress':
      return <Compass size={size} aria-hidden="true" />
    case 'edit':
      return <Pencil size={size} aria-hidden="true" />
    case 'new-chat':
      return <SquarePen size={size} aria-hidden="true" />
    case 'model':
      return <SlidersHorizontal size={size} aria-hidden="true" />
    case 'sources':
      return <Database size={size} aria-hidden="true" />
    case 'clear':
      return <Eraser size={size} aria-hidden="true" />
    case 'code':
      return <FileCode2 size={size} aria-hidden="true" />
    case 'file':
      return <FileText size={size} aria-hidden="true" />
    case 'book':
      return <BookOpen size={size} aria-hidden="true" />
    case 'folder':
      return <Folder size={size} aria-hidden="true" />
    case 'tool':
      return <Wrench size={size} aria-hidden="true" />
  }
}

export function composerOptionId(menuId: string, index: number): string {
  return `${menuId}-opt-${index}`
}

function menuAriaLabel(kind: ComposerTriggerKind): string {
  if (kind === 'slash') return 'Slash commands'
  if (kind === 'tag') return 'Annotation tags'
  return 'Tag files, sources, tags, and tools'
}

function emptyLabel(kind: ComposerTriggerKind, loading: boolean): string {
  if (loading) return 'Loading files…'
  if (kind === 'slash') return 'No matching commands.'
  if (kind === 'tag') return 'No matching tags.'
  return 'No matching files, tags, or tools.'
}

type ComposerMenuProps = {
  menuId: string
  kind: ComposerTriggerKind
  items: readonly ComposerMenuItem[]
  activeIndex: number
  loading?: boolean
  category?: MentionCategoryTab
  availableCategories?: readonly { id: MentionCategoryTab; label: string }[]
  onCategoryChange?: (category: MentionCategoryTab) => void
  onHoverIndex: (index: number) => void
  onSelect: (item: ComposerMenuItem) => void
}

/**
 * Floating listbox anchored above the chat composer for `/`, `@`, and `#` triggers.
 * Keyboard focus remains in the textarea while `aria-activedescendant` tracks the active option.
 */
export function ComposerMenu({
  menuId,
  kind,
  items,
  activeIndex,
  loading = false,
  category = 'all',
  availableCategories,
  onCategoryChange,
  onHoverIndex,
  onSelect,
}: ComposerMenuProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const sections: ComposerMenuSection[] = groupComposerMenuItems(items)

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  return (
    <div className="composer-menu" data-kind={kind}>
      {kind === 'mention' && availableCategories && availableCategories.length > 1 && (
        <div className="composer-menu-tabs" role="toolbar" aria-label="Filter mentions">
          {availableCategories.map((tab) => (
            <button
              key={tab.id}
              type="button"
              tabIndex={-1}
              className="composer-menu-tab"
              aria-pressed={category === tab.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onCategoryChange?.(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div
        id={menuId}
        ref={listRef}
        className="composer-menu-list"
        role="listbox"
        aria-label={menuAriaLabel(kind)}
      >
        {sections.length === 0 ? (
          <div className="composer-menu-empty" role="status">
            {emptyLabel(kind, loading)}
          </div>
        ) : (
          sections.map((section) => (
            <div key={section.label} className="composer-menu-group">
              <div className="composer-menu-group-label section-label">{section.label}</div>
              {section.entries.map(({ item, index }) => {
                const isActive = index === activeIndex
                const kindAttr =
                  item.icon === 'quiz' || item.icon === 'flashcards' || item.icon === 'explorer'
                    ? item.icon
                    : undefined
                return (
                  <button
                    key={item.id}
                    id={composerOptionId(menuId, index)}
                    type="button"
                    tabIndex={-1}
                    role="option"
                    aria-selected={isActive}
                    data-index={index}
                    data-active={isActive ? 'true' : undefined}
                    className={
                      isActive
                        ? 'composer-menu-item composer-menu-item--active'
                        : 'composer-menu-item'
                    }
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => onHoverIndex(index)}
                    onClick={() => onSelect(item)}
                  >
                    <span className="composer-menu-icon" data-kind={kindAttr}>
                      {renderComposerMenuIcon(item.icon)}
                    </span>
                    <span className="composer-menu-main">
                      <span
                        className={
                          item.monoTitle ? 'composer-menu-title mono' : 'composer-menu-title'
                        }
                      >
                        {item.title}
                      </span>
                      {item.subtitle && (
                        <span
                          className={
                            item.monoSubtitle ? 'composer-menu-sub mono' : 'composer-menu-sub'
                          }
                        >
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.meta && (
                      <span
                        className={
                          item.metaTone === 'warning'
                            ? 'composer-menu-meta composer-menu-meta--warning mono tabular'
                            : 'composer-menu-meta mono tabular'
                        }
                      >
                        {item.meta}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))
        )}
      </div>

      <div className="composer-menu-foot" aria-hidden="true">
        <span>↑↓ navigate</span>
        <span>↵ or Tab select</span>
        <span>Esc dismiss</span>
      </div>
    </div>
  )
}
