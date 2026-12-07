import './palette.css'
import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared/artifacts'
import type { ThreadDto } from '@corvus/shared/chat'
import type { SourceDto } from '@corvus/shared/sources'
import {
  Database,
  FileCode2,
  FolderOpen,
  Keyboard,
  Layers,
  ListChecks,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeft,
  PanelRight,
  Search,
  SquarePen,
  Sun,
} from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useSourceSearch } from '../../api/search.ts'
import type { ThemePreference } from '../../lib/theme.ts'
import {
  buildPaletteItems,
  groupPaletteItems,
  type PaletteCommand,
  type PaletteIconKind,
  sourceSearchNotice,
  splitSnippetParts,
} from './paletteItems.logic.ts'

type CommandPaletteProps = {
  open: boolean
  onClose: () => void
  threads: readonly ThreadDto[]
  artifacts: readonly ArtifactSummaryDto[]
  sources: readonly SourceDto[]
  theme: ThemePreference
  onNewChat: () => void
  onSelectThread: (threadId: string) => void
  onOpenArtifact: (artifactId: string) => void
  onSelectRef: (ref: string) => void
  onOpenTool: (kind: ArtifactKind) => void
  onOpenSources: () => void
  onTogglePanel: () => void
  onToggleSidebar: () => void
  onSetTheme: (theme: ThemePreference) => void
  onOpenShortcuts: () => void
}

function renderPaletteIcon(kind: PaletteIconKind): ReactNode {
  switch (kind) {
    case 'code':
      return <FileCode2 size={14} aria-hidden="true" />
    case 'thread':
      return <MessageSquare size={14} aria-hidden="true" />
    case 'quiz':
      return <ListChecks size={14} aria-hidden="true" />
    case 'flashcards':
      return <Layers size={14} aria-hidden="true" />
    case 'new-chat':
      return <SquarePen size={14} aria-hidden="true" />
    case 'browse':
      return <FolderOpen size={14} aria-hidden="true" />
    case 'sources':
      return <Database size={14} aria-hidden="true" />
    case 'sidebar':
      return <PanelLeft size={14} aria-hidden="true" />
    case 'panel':
      return <PanelRight size={14} aria-hidden="true" />
    case 'theme-light':
      return <Sun size={14} aria-hidden="true" />
    case 'theme-dark':
      return <Moon size={14} aria-hidden="true" />
    case 'theme-system':
      return <Monitor size={14} aria-hidden="true" />
    case 'shortcuts':
      return <Keyboard size={14} aria-hidden="true" />
  }
}

function renderSnippet(snippet: string): ReactNode {
  const parts = splitSnippetParts(snippet)
  if (parts.length === 1 && !parts[0]?.highlight) return parts[0]?.text ?? ''
  let offset = 0
  return parts.map((part) => {
    const key = `s@${offset}`
    offset += part.text.length
    return part.highlight ? (
      <mark key={key} className="palette-match">
        {part.text}
      </mark>
    ) : (
      part.text
    )
  })
}

export function CommandPalette({
  open,
  onClose,
  threads,
  artifacts,
  sources,
  theme,
  onNewChat,
  onSelectThread,
  onOpenArtifact,
  onSelectRef,
  onOpenTool,
  onOpenSources,
  onTogglePanel,
  onToggleSidebar,
  onSetTheme,
  onOpenShortcuts,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setDebouncedQuery('')
      setActiveIndex(0)
    }
  }, [open])

  const trimmedQuery = query.trim()
  const searchEligible = open && trimmedQuery.length >= 2 && sources.length > 0

  // Debounce FTS5 search text so the query key updates after a short pause.
  useEffect(() => {
    if (!searchEligible) {
      setDebouncedQuery('')
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmedQuery)
    }, 160)
    return () => window.clearTimeout(timer)
  }, [searchEligible, trimmedQuery])

  const searchQuery = useSourceSearch(debouncedQuery, searchEligible)
  const searchHits = searchEligible ? (searchQuery.data ?? []) : []
  const searching = searchEligible && (debouncedQuery !== trimmedQuery || searchQuery.isFetching)
  const searchNotice = searching
    ? null
    : sourceSearchNotice({
        query: trimmedQuery,
        eligible: searchEligible,
        error: searchQuery.isError ? searchQuery.error : null,
      })

  const items = useMemo(
    () => buildPaletteItems({ query, searchHits, threads, artifacts, sources, theme }),
    [query, searchHits, threads, artifacts, sources, theme],
  )
  const grouped = useMemo(() => groupPaletteItems(items), [items])

  const clampedIndex = items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1)

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-index="${clampedIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [clampedIndex])

  function runCommand(command: PaletteCommand): void {
    switch (command.type) {
      case 'ref':
        onSelectRef(command.ref)
        onClose()
        return
      case 'thread':
        onSelectThread(command.threadId)
        onClose()
        return
      case 'artifact':
        onOpenArtifact(command.artifactId)
        onClose()
        return
      case 'new-chat':
        onNewChat()
        onClose()
        return
      case 'tool':
        onClose()
        onOpenTool(command.kind)
        return
      case 'sources':
        onOpenSources()
        onClose()
        return
      case 'toggle-sidebar':
        onToggleSidebar()
        onClose()
        return
      case 'toggle-panel':
        onTogglePanel()
        onClose()
        return
      case 'set-theme':
        onSetTheme(command.theme)
        onClose()
        return
      case 'shortcuts':
        onClose()
        onOpenShortcuts()
        return
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (items.length > 0) setActiveIndex((i) => (i + 1) % items.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (items.length > 0) setActiveIndex((i) => (i - 1 + items.length) % items.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const chosen = items[clampedIndex]
      if (chosen) runCommand(chosen.command)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="palette-dialog translate-y-0 gap-0 p-0"
        initialFocus={inputRef}
      >
        <DialogTitle className="sr-only">Quick switcher and code search</DialogTitle>
        <div className="palette-head">
          <Search size={15} aria-hidden="true" className="palette-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            placeholder="Search chats, library, code, or commands…"
            aria-label="Search chats, library, code, and commands"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={handleKeyDown}
          />
          {searching && <span className="palette-status">searching…</span>}
        </div>

        <div className="palette-body" ref={listRef} role="listbox" aria-label="Results">
          {searchNotice && (
            <div className="palette-notice" role="status">
              {searchNotice}
            </div>
          )}
          {grouped.length === 0 ? (
            searchNotice ? null : (
              <div className="palette-empty">
                {searching ? 'Searching sources…' : 'No matching chats, files, or commands.'}
              </div>
            )
          ) : (
            grouped.map((group) => (
              <div key={group.label} className="palette-group">
                <div className="palette-group-label section-label">{group.label}</div>
                {group.entries.map(({ item, index }) => {
                  const isActive = index === clampedIndex
                  const subContent = item.snippet ? renderSnippet(item.snippet) : item.subtitle
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-index={index}
                      data-active={isActive ? 'true' : undefined}
                      className={isActive ? 'palette-item palette-item--active' : 'palette-item'}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => runCommand(item.command)}
                    >
                      <span
                        className="palette-item-icon"
                        data-kind={
                          item.icon === 'quiz' || item.icon === 'flashcards' ? item.icon : undefined
                        }
                      >
                        {renderPaletteIcon(item.icon)}
                      </span>
                      <span className="palette-item-main">
                        <span className="palette-item-title">{item.title}</span>
                        {subContent && (
                          <span
                            className={
                              item.snippet && !item.prose
                                ? 'palette-item-sub mono'
                                : 'palette-item-sub'
                            }
                          >
                            {subContent}
                          </span>
                        )}
                      </span>
                      {item.meta && <span className="palette-item-meta tabular">{item.meta}</span>}
                      {item.shortcut && (
                        <span className="palette-item-meta palette-item-shortcut">
                          {item.shortcut}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
