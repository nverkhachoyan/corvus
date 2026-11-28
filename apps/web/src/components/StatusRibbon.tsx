import type { SourceDto } from '@corvus/shared'

type StatusRibbonProps = {
  sources: readonly SourceDto[]
  onOpenSources: () => void
}

function formatGitSummary(source: SourceDto): string {
  const parts: string[] = [source.id]
  if (source.git) {
    parts.push(source.git.branch ?? 'detached')
    if (source.git.head) {
      parts.push(source.git.head.slice(0, 7))
    }
    parts.push(source.git.uncommitted === 0 ? 'clean' : `${source.git.uncommitted} uncommitted`)
  }
  return parts.join(' · ')
}

export function StatusRibbon({ sources, onOpenSources }: StatusRibbonProps) {
  const gitSources = sources.filter((source) => source.kind === 'git')

  if (gitSources.length === 0) {
    return (
      <div className="status-ribbon">
        <button type="button" className="status-item" onClick={onOpenSources}>
          <span className="status-bead status-bead--warning" aria-hidden="true" />
          <span className="mono">
            {sources.length === 0
              ? 'no sources'
              : `${sources.length} folder source${sources.length === 1 ? '' : 's'}`}
          </span>
        </button>
      </div>
    )
  }

  return (
    <section className="status-ribbon" aria-label="Git source status">
      {gitSources.map((source) => {
        const watchingLabel = source.watching ? 'Watcher live' : 'Watcher inactive'
        return (
          <button
            key={source.id}
            type="button"
            className="status-item"
            onClick={onOpenSources}
            title={`${source.rootPath} (${watchingLabel})`}
          >
            <span
              className={
                source.watching
                  ? 'status-bead status-bead--success'
                  : 'status-bead status-bead--warning'
              }
              aria-hidden="true"
            />
            <span className="mono tabular">{formatGitSummary(source)}</span>
            <span className="sr-only"> ({watchingLabel})</span>
          </button>
        )
      })}
    </section>
  )
}
