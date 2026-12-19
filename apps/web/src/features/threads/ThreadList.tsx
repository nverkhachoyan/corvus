import { Button } from '@/components/ui/button'
import './threads.css'
import type { ThreadDto } from '@corvus/shared/chat'
import { Pencil, Search, Trash2, X } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { isImeComposing } from '../../lib/platform.ts'
import { includesFolded } from '../../lib/textMatch.ts'
import { type DayGroup, dayGroup, formatRelativeTime, formatShortAge } from '../../lib/time.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'

type ThreadListProps = {
  threads: readonly ThreadDto[]
  activeThreadId: string | null
  loading: boolean
  /** Why the list could not be loaded, shown only while it is empty. */
  error: string | null
  actionError?: string | null
  onRetry?: () => void
  onSelectThread: (threadId: string) => void
  onRenameThread: (threadId: string, title: string) => Promise<void>
  onDeleteThread: (thread: ThreadDto) => void
}

export function ThreadList({
  threads,
  activeThreadId,
  loading,
  error,
  actionError = null,
  onRetry,
  onSelectThread,
  onRenameThread,
  onDeleteThread,
}: ThreadListProps) {
  const [filter, setFilter] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)
  const editInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus()
      editInputRef.current.select()
    }
  }, [editingId])

  if (error && threads.length === 0) {
    return (
      <StateLine className="rail-empty" error onRetry={onRetry}>
        {error}
      </StateLine>
    )
  }

  if (loading && threads.length === 0) {
    return <StateLine className="rail-empty">Loading chats…</StateLine>
  }

  if (threads.length === 0) {
    return <StateLine className="rail-empty">No chats yet.</StateLine>
  }

  const needle = filter.trim()
  const sorted = [...threads]
    .filter((t) => !needle || includesFolded(t.title ?? 'Untitled', needle))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))

  const now = new Date()
  const groups: { label: DayGroup; threads: ThreadDto[] }[] = []
  for (const thread of sorted) {
    const label = dayGroup(thread.updatedAt, now)
    const last = groups.at(-1)
    if (last && last.label === label) last.threads.push(thread)
    else groups.push({ label, threads: [thread] })
  }

  function startRename(thread: ThreadDto): void {
    setEditingId(thread.id)
    setEditValue(thread.title?.trim() || 'Untitled')
  }

  async function commitRename(event?: FormEvent): Promise<void> {
    event?.preventDefault()
    if (!editingId) return
    const trimmed = editValue.trim()
    const targetId = editingId
    setEditingId(null)
    if (!trimmed) return
    const current = threads.find((t) => t.id === targetId)
    if (current && (current.title?.trim() || 'Untitled') === trimmed) return
    setSavingId(targetId)
    try {
      await onRenameThread(targetId, trimmed)
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="thread-pane">
      {actionError && (
        <StateLine className="rail-empty" error>
          {actionError}
        </StateLine>
      )}
      {threads.length > 3 && (
        <div className="thread-filter">
          <Search size={12} aria-hidden="true" className="thread-filter-icon" />
          <input
            type="text"
            className="thread-filter-input"
            placeholder="Filter chats…"
            aria-label="Filter chats"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filter) {
                e.preventDefault()
                e.stopPropagation()
                setFilter('')
              }
            }}
          />
          {filter && (
            <button
              type="button"
              className="thread-filter-clear"
              aria-label="Clear filter"
              onClick={() => setFilter('')}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <StateLine className="rail-empty">No matching chats.</StateLine>
      ) : (
        <div className="thread-groups">
          {groups.map((group) => {
            const headingId = `thread-group-${group.label.toLowerCase().replace(/\s+/g, '-')}`
            return (
              <section key={group.label} className="thread-group" aria-labelledby={headingId}>
                <div id={headingId} className="thread-group-label section-label">
                  {group.label}
                </div>
                <ul className="thread-list">
                  {group.threads.map((thread) => {
                    const active = thread.id === activeThreadId
                    const title = thread.title?.trim() || 'Untitled'
                    const isEditing = editingId === thread.id

                    if (isEditing) {
                      return (
                        <li key={thread.id} className="thread-row thread-row--editing">
                          <form className="thread-edit-form" onSubmit={(e) => void commitRename(e)}>
                            <input
                              ref={editInputRef}
                              type="text"
                              className="thread-edit-input"
                              aria-label="Rename chat"
                              value={editValue}
                              maxLength={200}
                              onChange={(e) => setEditValue(e.target.value)}
                              onBlur={() => void commitRename()}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && isImeComposing(e)) {
                                  e.preventDefault()
                                  return
                                }
                                if (e.key === 'Escape') {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  setEditingId(null)
                                }
                              }}
                            />
                          </form>
                        </li>
                      )
                    }

                    return (
                      <li
                        key={thread.id}
                        className={active ? 'thread-row thread-row--active' : 'thread-row'}
                      >
                        <button
                          type="button"
                          className={active ? 'thread-item thread-item--active' : 'thread-item'}
                          aria-current={active ? 'page' : undefined}
                          disabled={savingId === thread.id}
                          onClick={() => onSelectThread(thread.id)}
                          title={`${title} · ${formatRelativeTime(thread.updatedAt)}`}
                        >
                          <span className="thread-item-title">{title}</span>
                          {thread.running ? (
                            <span className="thread-item-running" title="Answering…">
                              <span className="streaming-dot" aria-hidden="true" />
                              <span className="sr-only">answering</span>
                            </span>
                          ) : (
                            <span className="thread-item-time tabular">
                              {formatShortAge(thread.updatedAt)}
                            </span>
                          )}
                        </button>
                        <div className="thread-row-actions">
                          <Hint label="Rename" side="top">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Rename ${title}`}
                              onClick={() => startRename(thread)}
                            >
                              <Pencil aria-hidden="true" />
                            </Button>
                          </Hint>
                          <Hint label="Delete" side="top">
                            <Button
                              type="button"
                              variant="ghost-destructive"
                              size="icon-xs"
                              aria-label={`Delete ${title}`}
                              onClick={() => onDeleteThread(thread)}
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </Hint>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
