import type { SourceDto } from '@corvus/shared'
import { Hint } from '../../ui/Hint.tsx'

/** One line per source at the foot of the rail (`● sysprog main 40a0210 ±1`); opens Sources. */
export function GitStatusLines({
  sources,
  offline,
  onSelect,
}: {
  sources: readonly SourceDto[]
  /** The last status poll could not reach the server: one line says so instead. */
  offline: boolean
  onSelect: () => void
}) {
  if (offline) {
    return (
      <button type="button" className="rail-status" onClick={onSelect}>
        <span className="status-bead status-bead--danger" aria-hidden="true" />
        <span>Server offline</span>
      </button>
    )
  }
  if (sources.length === 0) {
    return (
      <button type="button" className="rail-status" onClick={onSelect}>
        <span className="status-bead status-bead--warning" aria-hidden="true" />
        <span>Add a source</span>
      </button>
    )
  }
  return (
    <div className="rail-status-list">
      {sources.map((source) => {
        const uncommitted = source.git?.uncommitted ?? 0
        const watch = source.watching ? 'watcher live' : 'watcher off'
        return (
          <Hint key={source.id} label={`${source.rootPath} · ${watch}`} side="right">
            <button type="button" className="rail-status" onClick={onSelect}>
              <span
                className={
                  source.watching
                    ? 'status-bead status-bead--success'
                    : 'status-bead status-bead--warning'
                }
                aria-hidden="true"
              />
              <span className="sr-only">Sources: </span>
              <span className="mono rail-status-id">{source.id}</span>
              {source.git && (
                <span className="mono rail-status-git tabular">
                  {source.git.branch ?? 'detached'} {source.git.head?.slice(0, 7)}
                </span>
              )}
              {uncommitted > 0 && (
                <span className="mono rail-status-changes rail-status-changes--dirty">
                  ±{uncommitted}
                </span>
              )}
            </button>
          </Hint>
        )
      })}
    </div>
  )
}
