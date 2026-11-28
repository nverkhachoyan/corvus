import { Dialog } from '@base-ui/react/dialog'
import type {
  ArtifactKind,
  ArtifactSummaryDto,
  SearchHitDto,
  SourceDto,
  ThreadDto,
} from '@corvus/shared'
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
import { searchSources } from '../../api/client.ts'
import { describeScope, formatScore } from '../../lib/artifacts.ts'
import { shortRefLabel } from '../../lib/refs.ts'
import type { ThemePreference } from '../../lib/theme.ts'
import { formatShortAge } from '../../lib/time.ts'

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

type PaletteItem = {
  id: string
  group: 'Code & notes' | 'Threads' | 'Library' | 'Actions'
  title: string
  subtitle?: ReactNode
  meta?: string
  icon: ReactNode
  onSelect: () => void
}

function matchesQuery(needle: string, ...fields: (string | null | undefined)[]): boolean {
  if (!needle) return true
  const hay = fields
    .filter((f): f is string => Boolean(f))
    .join(' ')
    .toLowerCase()
  return needle
    .split(/\s+/)
    .filter(Boolean)
    .every((tok) => hay.includes(tok))
}

function renderSnippet(snippet: string): ReactNode {
  const cleaned = snippet.replace(/\s+/g, ' ').trim()
  if (!cleaned.includes('«')) return cleaned
  const parts = cleaned.split(/(«[^»]+»)/g)
  let offset = 0
  return parts.map((part) => {
    const key = `s@${offset}`
    offset += part.length
    if (part.startsWith('«') && part.endsWith('»')) {
      return (
        <mark key={key} className="palette-match">
          {part.slice(1, -1)}
        </mark>
      )
    }
    return part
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
  const [activeIndex, setActiveIndex] = useState(0)
  const [searchHits, setSearchHits] = useState<SearchHitDto[]>([])
  const [searching, setSearching] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActiveIndex(0)
      setSearchHits([])
      setSearching(false)
    }
  }, [open])

  // Debounced live FTS5 search across registered sources when query >= 2 chars.
  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (trimmed.length < 2 || sources.length === 0) {
      setSearchHits([])
      setSearching(false)
      return
    }

    const controller = new AbortController()
    setSearching(true)
    const timer = window.setTimeout(() => {
      searchSources({ query: trimmed, limit: 8 }, controller.signal)
        .then((hits) => {
          setSearchHits(hits)
          setSearching(false)
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          setSearchHits([])
          setSearching(false)
        })
    }, 160)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, query, sources.length])

  const items = useMemo<PaletteItem[]>(() => {
    const needle = query.trim().toLowerCase()
    const list: PaletteItem[] = []

    // 1. Live source hits (when searching)
    for (const hit of searchHits) {
      list.push({
        id: `hit:${hit.ref}`,
        group: 'Code & notes',
        title: shortRefLabel(hit.ref),
        subtitle: renderSnippet(hit.snippet),
        meta: `${hit.sourceId} · ${hit.role}`,
        icon: <FileCode2 size={14} aria-hidden="true" />,
        onSelect: () => {
          onSelectRef(hit.ref)
          onClose()
        },
      })
    }

    // 2. Threads
    const matchedThreads = threads
      .filter((t) => matchesQuery(needle, t.title ?? 'Untitled'))
      .slice(0, needle ? 8 : 5)
    for (const thread of matchedThreads) {
      list.push({
        id: `thread:${thread.id}`,
        group: 'Threads',
        title: thread.title?.trim() || 'Untitled',
        meta: formatShortAge(thread.updatedAt),
        icon: <MessageSquare size={14} aria-hidden="true" />,
        onSelect: () => {
          onSelectThread(thread.id)
          onClose()
        },
      })
    }

    // 3. Library artifacts
    const matchedArtifacts = artifacts
      .filter((a) => matchesQuery(needle, a.title, a.kind, describeScope(a.scope)))
      .slice(0, needle ? 8 : 4)
    for (const artifact of matchedArtifacts) {
      const scoreText =
        artifact.kind === 'quiz'
          ? artifact.attemptCount > 0
            ? formatScore(artifact.lastScore, artifact.itemCount)
            : 'new'
          : `${artifact.itemCount} cards`
      list.push({
        id: `artifact:${artifact.id}`,
        group: 'Library',
        title: artifact.title,
        subtitle: describeScope(artifact.scope),
        meta: scoreText,
        icon:
          artifact.kind === 'quiz' ? (
            <ListChecks size={14} aria-hidden="true" />
          ) : (
            <Layers size={14} aria-hidden="true" />
          ),
        onSelect: () => {
          onOpenArtifact(artifact.id)
          onClose()
        },
      })
    }

    // 4. Actions
    const actions: PaletteItem[] = [
      {
        id: 'act:new-chat',
        group: 'Actions',
        title: 'New chat',
        subtitle: 'Start a fresh conversation',
        meta: 'Alt+N',
        icon: <SquarePen size={14} aria-hidden="true" />,
        onSelect: () => {
          onNewChat()
          onClose()
        },
      },
      {
        id: 'act:quiz',
        group: 'Actions',
        title: 'Generate quiz',
        subtitle: 'Multiple-choice questions with citations',
        icon: <ListChecks size={14} aria-hidden="true" />,
        onSelect: () => {
          onClose()
          onOpenTool('quiz')
        },
      },
      {
        id: 'act:cards',
        group: 'Actions',
        title: 'Generate flashcards',
        subtitle: 'Front/back recall deck with citations',
        icon: <Layers size={14} aria-hidden="true" />,
        onSelect: () => {
          onClose()
          onOpenTool('flashcards')
        },
      },
      ...sources.map<PaletteItem>((source) => ({
        id: `act:browse:${source.id}`,
        group: 'Actions',
        title: `Browse ${source.id} files`,
        subtitle: source.rootPath,
        meta: `${source.files} files`,
        icon: <FolderOpen size={14} aria-hidden="true" />,
        onSelect: () => {
          onSelectRef(`${source.id}:`)
          onClose()
        },
      })),
      {
        id: 'act:sources',
        group: 'Actions',
        title: 'Manage sources',
        subtitle: 'Add, remove, or re-index repositories',
        icon: <Database size={14} aria-hidden="true" />,
        onSelect: () => {
          onOpenSources()
          onClose()
        },
      },
      {
        id: 'act:sidebar',
        group: 'Actions',
        title: 'Toggle sidebar',
        meta: '⌘B',
        icon: <PanelLeft size={14} aria-hidden="true" />,
        onSelect: () => {
          onToggleSidebar()
          onClose()
        },
      },
      {
        id: 'act:panel',
        group: 'Actions',
        title: 'Toggle Library & File panel',
        meta: '⌘\\',
        icon: <PanelRight size={14} aria-hidden="true" />,
        onSelect: () => {
          onTogglePanel()
          onClose()
        },
      },
      {
        id: 'act:theme-light',
        group: 'Actions',
        title: 'Theme: Light',
        meta: theme === 'light' ? 'active' : undefined,
        icon: <Sun size={14} aria-hidden="true" />,
        onSelect: () => {
          onSetTheme('light')
          onClose()
        },
      },
      {
        id: 'act:theme-dark',
        group: 'Actions',
        title: 'Theme: Dark',
        meta: theme === 'dark' ? 'active' : undefined,
        icon: <Moon size={14} aria-hidden="true" />,
        onSelect: () => {
          onSetTheme('dark')
          onClose()
        },
      },
      {
        id: 'act:theme-system',
        group: 'Actions',
        title: 'Theme: System',
        meta: theme === 'system' ? 'active' : undefined,
        icon: <Monitor size={14} aria-hidden="true" />,
        onSelect: () => {
          onSetTheme('system')
          onClose()
        },
      },
      {
        id: 'act:shortcuts',
        group: 'Actions',
        title: 'Keyboard shortcuts',
        meta: '?',
        icon: <Keyboard size={14} aria-hidden="true" />,
        onSelect: () => {
          onClose()
          onOpenShortcuts()
        },
      },
    ]

    for (const action of actions) {
      if (
        matchesQuery(
          needle,
          action.title,
          typeof action.subtitle === 'string' ? action.subtitle : undefined,
        )
      ) {
        list.push(action)
      }
    }

    return list
  }, [
    query,
    searchHits,
    threads,
    artifacts,
    sources,
    theme,
    onClose,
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
  ])

  const clampedIndex = items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1)

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-index="${clampedIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [clampedIndex])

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
      if (chosen) chosen.onSelect()
    }
  }

  // Group items preserving order.
  const grouped = useMemo(() => {
    const groups: {
      label: PaletteItem['group']
      entries: { item: PaletteItem; index: number }[]
    }[] = []
    items.forEach((item, index) => {
      const existing = groups.find((g) => g.label === item.group)
      if (existing) existing.entries.push({ item, index })
      else groups.push({ label: item.group, entries: [{ item, index }] })
    })
    return groups
  }, [items])

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="palette-dialog" initialFocus={inputRef}>
          <Dialog.Title className="sr-only">Quick switcher and code search</Dialog.Title>
          <div className="palette-head">
            <Search size={15} aria-hidden="true" className="palette-search-icon" />
            <input
              ref={inputRef}
              type="text"
              className="palette-input"
              placeholder="Search chats, library, code, or commands…"
              aria-label="Search threads, library, code, and commands"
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
            {grouped.length === 0 ? (
              <div className="palette-empty">
                {searching ? 'Searching sources…' : 'No matching threads, files, or commands.'}
              </div>
            ) : (
              grouped.map((group) => (
                <div key={group.label} className="palette-group">
                  <div className="palette-group-label section-label">{group.label}</div>
                  {group.entries.map(({ item, index }) => {
                    const isActive = index === clampedIndex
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
                        onClick={item.onSelect}
                      >
                        <span className="palette-item-icon">{item.icon}</span>
                        <span className="palette-item-main">
                          <span className="palette-item-title">{item.title}</span>
                          {item.subtitle && (
                            <span className="palette-item-sub mono">{item.subtitle}</span>
                          )}
                        </span>
                        {item.meta && (
                          <span className="palette-item-meta tabular">{item.meta}</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              ))
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
