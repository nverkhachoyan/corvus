import type { ThreadDto } from '@corvus/shared'
import { formatRelativeTime } from '../lib/time.ts'

type ThreadListProps = {
  threads: readonly ThreadDto[]
  activeThreadId: string | null
  loading: boolean
  onSelectThread: (threadId: string) => void
}

export function ThreadList({ threads, activeThreadId, loading, onSelectThread }: ThreadListProps) {
  if (loading && threads.length === 0) {
    return <p className="rail-empty">Loading threads…</p>
  }

  if (threads.length === 0) {
    return <p className="rail-empty">No conversations yet.</p>
  }

  const sorted = [...threads].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))

  return (
    <ul className="thread-list">
      {sorted.map((thread) => {
        const active = thread.id === activeThreadId
        const title = thread.title?.trim() || 'Untitled'
        return (
          <li key={thread.id}>
            <button
              type="button"
              className={active ? 'thread-item thread-item--active' : 'thread-item'}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectThread(thread.id)}
              title={title}
            >
              <span className="thread-item-title">{title}</span>
              <span className="thread-item-time mono tabular">
                {thread.running ? (
                  <span className="thread-item-running">
                    <span className="streaming-dot" aria-hidden="true" />
                    answering…
                  </span>
                ) : (
                  formatRelativeTime(thread.updatedAt)
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
