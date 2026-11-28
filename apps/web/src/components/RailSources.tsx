import type { SourceDto } from '@corvus/shared'
import { FolderOpen, RefreshCw, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { reindexSource } from '../api.ts'
import { formatRelativeTime } from '../lib/time.ts'
import { Hint } from './Hint.tsx'

function shortHead(source: SourceDto): string | null {
  return source.git?.head ? source.git.head.slice(0, 7) : null
}

function describeChanges(source: SourceDto): string | null {
  if (!source.git) return null
  return source.git.uncommitted === 0 ? 'clean' : `${source.git.uncommitted} uncommitted`
}

function Bead({ source, withHint = true }: { source: SourceDto; withHint?: boolean }) {
  const label = source.watching ? 'Watcher live' : 'Watcher inactive'
  const dot = (
    <span
      className={
        source.watching ? 'status-bead status-bead--success' : 'status-bead status-bead--warning'
      }
      aria-hidden="true"
    />
  )
  return (
    <>
      {withHint ? (
        <Hint label={label} side="right">
          {dot}
        </Hint>
      ) : (
        dot
      )}
      <span className="sr-only">({label})</span>
    </>
  )
}

/** One line per git source at the foot of the rail: `sysprog main 40a0210 · clean`. */
export function GitStatusLines({
  sources,
  onSelect,
}: {
  sources: readonly SourceDto[]
  onSelect: () => void
}) {
  const gitSources = sources.filter((s) => s.kind === 'git')
  if (sources.length === 0) {
    return (
      <button type="button" className="rail-status" onClick={onSelect}>
        <span className="status-bead status-bead--warning" aria-hidden="true" />
        <span className="mono">no sources</span>
      </button>
    )
  }
  if (gitSources.length === 0) return null
  return (
    <div className="rail-status-list">
      {gitSources.map((source) => (
        <Hint key={source.id} label={`${source.rootPath} · show sources`} side="right">
          <button type="button" className="rail-status" onClick={onSelect}>
            <Bead source={source} withHint={false} />
            <span className="mono rail-status-id">{source.id}</span>
            <span className="mono rail-status-git tabular">
              {source.git?.branch ?? 'detached'} {shortHead(source)}
            </span>
            <span
              className={
                source.git && source.git.uncommitted > 0
                  ? 'mono rail-status-changes rail-status-changes--dirty'
                  : 'mono rail-status-changes'
              }
            >
              {source.git && source.git.uncommitted > 0 ? `±${source.git.uncommitted}` : 'clean'}
            </span>
          </button>
        </Hint>
      ))}
    </div>
  )
}

type RailSourcesProps = {
  sources: readonly SourceDto[]
  loading: boolean
  error: string | null
  onRefresh: () => Promise<void>
  onManage: () => void
  onBrowseSource: (sourceId: string) => void
}

/** The rail's Sources tab: what Corvus reads, how fresh it is, and re-index. */
export function RailSources({
  sources,
  loading,
  error,
  onRefresh,
  onManage,
  onBrowseSource,
}: RailSourcesProps) {
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const [notice, setNotice] = useState<{ id: string; text: string; error: boolean } | null>(null)

  async function handleReindex(id: string): Promise<void> {
    setBusyIds((prev) => new Set(prev).add(id))
    setNotice(null)
    try {
      const r = await reindexSource(id)
      setNotice({
        id,
        text: `+${r.added} ~${r.updated} −${r.removed} · ${r.durationMs} ms`,
        error: false,
      })
      await onRefresh()
    } catch (err: unknown) {
      setNotice({ id, text: err instanceof Error ? err.message : 'Re-index failed', error: true })
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  return (
    <div className="rail-sources">
      {error && (
        <div className="inline-alert inline-alert--error" role="alert">
          {error}
        </div>
      )}
      {loading && sources.length === 0 ? (
        <p className="rail-empty" role="status">
          Loading sources…
        </p>
      ) : sources.length === 0 ? (
        <p className="rail-empty">No sources yet. Add your study repo to start.</p>
      ) : (
        <ul className="rail-source-list">
          {sources.map((source) => {
            const isBusy = busyIds.has(source.id)
            return (
              <li key={source.id} className="rail-source" title={source.rootPath}>
                <div className="rail-source-head">
                  <Bead source={source} />
                  <span className="mono rail-source-id">{source.id}</span>
                  <span className="kind-tag mono">{source.kind}</span>
                  <div className="rail-source-actions">
                    <Hint label="Browse files" side="top">
                      <button
                        type="button"
                        className="btn btn--ghost btn--icon"
                        aria-label={`Browse ${source.id} files`}
                        onClick={() => onBrowseSource(source.id)}
                      >
                        <FolderOpen size={13} aria-hidden="true" />
                      </button>
                    </Hint>
                    <Hint label="Re-index" side="top">
                      <button
                        type="button"
                        className="btn btn--ghost btn--icon"
                        aria-label={`Re-index ${source.id}`}
                        aria-busy={isBusy}
                        disabled={isBusy}
                        onClick={() => void handleReindex(source.id)}
                      >
                        <RefreshCw
                          size={13}
                          aria-hidden="true"
                          className={isBusy ? 'spin' : undefined}
                        />
                      </button>
                    </Hint>
                  </div>
                </div>
                {source.git && (
                  <div className="rail-source-meta mono tabular">
                    {source.git.branch ?? 'detached'} · {shortHead(source)} ·{' '}
                    <span className={source.git.uncommitted > 0 ? 'git-dirty' : undefined}>
                      {describeChanges(source)}
                    </span>
                  </div>
                )}
                <div className="rail-source-meta mono tabular">
                  {source.files} files · {source.chunks} chunks
                </div>
                <div className="rail-source-meta mono tabular text-muted">
                  indexed {formatRelativeTime(source.lastIndexedAt)}
                </div>
                {notice?.id === source.id && (
                  <div
                    className={
                      notice.error
                        ? 'rail-source-notice rail-source-notice--error'
                        : 'rail-source-notice'
                    }
                    role={notice.error ? 'alert' : 'status'}
                  >
                    {notice.text}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <button type="button" className="btn btn--ghost rail-manage" onClick={onManage}>
        <Settings2 size={14} aria-hidden="true" />
        <span>Add or remove sources</span>
      </button>
    </div>
  )
}
