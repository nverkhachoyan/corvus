import type { ThreadDto } from '@corvus/shared'
import { type DayGroup, dayGroup, formatRelativeTime, formatShortAge } from '../lib/time.ts'

type ThreadListProps = {
  threads: readonly ThreadDto[]
  activeThreadId: string | null
  loading: boolean
  onSelectThread: (threadId: string) => void
}

export function ThreadList({ threads, activeThreadId, loading, onSelectThread }: ThreadListProps) {
  if (loading && threads.length === 0) {
    return (
      <p className="rail-empty" role="status">
        Loading threads…
      </p>
    )
  }

  if (threads.length === 0) {
    return <p className="rail-empty">No conversations yet.</p>
  }

  const sorted = [...threads].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const now = new Date()
  const groups: { label: DayGroup; threads: ThreadDto[] }[] = []
  for (const thread of sorted) {
    const label = dayGroup(thread.updatedAt, now)
    const last = groups.at(-1)
    if (last && last.label === label) last.threads.push(thread)
    else groups.push({ label, threads: [thread] })
  }

  return (
    <div className="thread-groups">
      {groups.map((group) => {
        const headingId = `thread-group-${group.label.toLowerCase().replace(/\s+/g, '-')}`
        return (
          <section key={group.label} className="thread-group" aria-labelledby={headingId}>
            <div id={headingId} className="thread-group-label label-mono">
              {group.label}
            </div>
            <ul className="thread-list">
              {group.threads.map((thread) => {
                const active = thread.id === activeThreadId
                const title = thread.title?.trim() || 'Untitled'
                return (
                  <li key={thread.id}>
                    <button
                      type="button"
                      className={active ? 'thread-item thread-item--active' : 'thread-item'}
                      aria-current={active ? 'page' : undefined}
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
                        <span className="thread-item-time mono tabular">
                          {formatShortAge(thread.updatedAt)}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
