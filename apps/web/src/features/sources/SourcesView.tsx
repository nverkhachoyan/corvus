import './sources.css'
import type { IndexResultDto, SourceDto } from '@corvus/shared'
import { FolderOpen, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useReindexSource, useRemoveSource } from '../../api/sources.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import { confirm } from '../../state/confirm.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { AddSourcePanel } from './AddSourcePanel.tsx'

function formatIndexSummary(sourceId: string, result: IndexResultDto): string {
  return `Re-indexed ${sourceId}: +${result.added} added, ~${result.updated} updated, -${result.removed} removed · ${result.chunks} chunks (${result.durationMs} ms)`
}

export function SourcesView() {
  const statusQuery = useStatus()
  const sources = statusQuery.data?.sources ?? []
  const loading = !statusQuery.isFetched
  const error = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)

  const [formOpen, setFormOpen] = useState(false)
  const reindexMutation = useReindexSource()
  const removeMutation = useRemoveSource()
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)

  async function handleReindex(sourceId: string): Promise<void> {
    setNotice(null)
    try {
      const result = await reindexMutation.mutateAsync(sourceId)
      setNotice({ kind: 'info', text: formatIndexSummary(sourceId, result) })
    } catch (err: unknown) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to re-index ${sourceId}`,
      })
    }
  }

  async function handleRemove(sourceId: string, kind: SourceDto['kind']): Promise<void> {
    const confirmed = await confirm({
      title: `Remove source "${sourceId}"?`,
      description:
        kind === 'book'
          ? 'The book Corvus keeps will be deleted, with its index and its asides.'
          : kind === 'file'
            ? "Corvus's copy of the uploaded file will be deleted, with its index."
            : 'Indexed chunks will be removed; files on disk are never modified.',
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (!confirmed) return

    setNotice(null)
    try {
      await removeMutation.mutateAsync(sourceId)
      setNotice({ kind: 'info', text: `Removed source "${sourceId}".` })
    } catch (err: unknown) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to remove ${sourceId}`,
      })
    }
  }

  return (
    <section className="sources-view" aria-label="Sources">
      <div className="sources-inner">
        <div className="sources-header">
          <h1 className="sources-title">Sources</h1>
          <button
            type="button"
            className="btn btn--primary"
            aria-expanded={formOpen}
            onClick={() => setFormOpen((prev) => !prev)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add source</span>
          </button>
        </div>

        {formOpen && (
          <AddSourcePanel
            className="card"
            onAdded={(sourceIds) => {
              setFormOpen(false)
              const names = sourceIds.map((id) => `"${id}"`).join(', ')
              setNotice({
                kind: 'info',
                text: sourceIds.length === 1 ? `Added source ${names}.` : `Added sources ${names}.`,
              })
            }}
            onCancel={() => setFormOpen(false)}
          />
        )}

        {notice && <StateLine error={notice.kind === 'error'}>{notice.text}</StateLine>}

        {error && sources.length > 0 && <StateLine error>{error}</StateLine>}

        <div className="card table-card">
          {error && sources.length === 0 ? (
            <StateLine className="table-empty" error onRetry={() => void statusQuery.refetch()}>
              {error}
            </StateLine>
          ) : loading && sources.length === 0 ? (
            <StateLine className="table-empty">Loading sources…</StateLine>
          ) : sources.length === 0 ? (
            <StateLine className="table-empty">
              No sources yet. Add a repository or folder with <strong>Add source</strong>.
            </StateLine>
          ) : (
            <div className="table-scroll">
              <table className="sources-table">
                <thead>
                  <tr>
                    <th scope="col">Source</th>
                    <th scope="col">Root path</th>
                    <th scope="col">Branch / HEAD</th>
                    <th scope="col">Index</th>
                    <th scope="col">Indexed</th>
                    <th scope="col">Watcher</th>
                    <th scope="col" className="col-actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((source) => {
                    const busyAction =
                      reindexMutation.isPending && reindexMutation.variables === source.id
                        ? 'reindex'
                        : removeMutation.isPending && removeMutation.variables === source.id
                          ? 'remove'
                          : null
                    const isBusy = busyAction !== null
                    return (
                      <tr key={source.id}>
                        <td className="mono cell-id">
                          <span className="cell-id-wrap">
                            <span>{source.id}</span>
                            <span className="kind-tag">
                              {source.kind === 'file' ? 'uploaded' : source.kind}
                            </span>
                          </span>
                        </td>
                        <td className="mono cell-path" title={source.rootPath}>
                          {source.kind === 'file' ? (
                            <>
                              <span className="text-muted">Copy of </span>
                              {source.file?.path ?? 'a missing file'}
                            </>
                          ) : source.kind === 'book' ? (
                            <span className="text-muted">Kept by Corvus</span>
                          ) : (
                            source.rootPath
                          )}
                        </td>
                        <td
                          className="mono tabular cell-git"
                          data-empty={source.git ? undefined : 'true'}
                        >
                          {source.git ? (
                            <>
                              <span>{source.git.branch ?? 'detached'}</span>
                              {source.git.head && (
                                <span className="text-muted"> · {source.git.head.slice(0, 7)}</span>
                              )}
                              {source.git.uncommitted > 0 && (
                                <span className="git-dirty"> · ±{source.git.uncommitted}</span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="tabular cell-index">
                          {source.files === 1 ? '1 file' : `${source.files} files`}{' '}
                          <span className="text-muted">
                            · {source.chunks === 1 ? '1 chunk' : `${source.chunks} chunks`}
                          </span>
                        </td>
                        <td
                          className="tabular cell-time"
                          title={source.lastIndexedAt ?? 'Never indexed'}
                        >
                          <span className="cell-label">Indexed </span>
                          {formatRelativeTime(source.lastIndexedAt)}
                        </td>
                        <td
                          data-empty={
                            source.kind === 'file' || source.kind === 'book' ? 'true' : undefined
                          }
                        >
                          {source.kind === 'file' || source.kind === 'book' ? (
                            <span
                              className="text-muted"
                              title={
                                source.kind === 'book'
                                  ? 'A book changes only when Corvus writes it'
                                  : 'An uploaded copy never changes'
                              }
                            >
                              —
                            </span>
                          ) : (
                            <span className="watching-cell">
                              <span
                                className={
                                  source.watching
                                    ? 'status-bead status-bead--success'
                                    : 'status-bead status-bead--warning'
                                }
                                aria-hidden="true"
                              />
                              <span>{source.watching ? 'Live' : 'Off'}</span>
                            </span>
                          )}
                        </td>
                        <td className="col-actions">
                          <div className="row-actions">
                            <Hint label="Browse" side="top">
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm row-action"
                                onClick={() => openFileBrowser(`${source.id}:`)}
                                aria-label={`Browse ${source.id} files`}
                              >
                                <FolderOpen size={13} aria-hidden="true" />
                                <span className="row-action-label">Browse</span>
                              </button>
                            </Hint>
                            <Hint label="Re-index" side="top">
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm row-action"
                                disabled={isBusy}
                                aria-busy={busyAction === 'reindex'}
                                aria-label={`Re-index ${source.id}`}
                                onClick={() => handleReindex(source.id)}
                              >
                                <RefreshCw
                                  size={13}
                                  aria-hidden="true"
                                  className={busyAction === 'reindex' ? 'spin' : undefined}
                                />
                                <span className="row-action-label">
                                  {busyAction === 'reindex' ? 'Re-indexing…' : 'Re-index'}
                                </span>
                              </button>
                            </Hint>
                            <Hint label="Remove" side="top">
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm row-action btn--danger-hover"
                                disabled={isBusy}
                                aria-busy={busyAction === 'remove'}
                                onClick={() => void handleRemove(source.id, source.kind)}
                                aria-label={`Remove ${source.id}`}
                              >
                                <Trash2 size={13} aria-hidden="true" />
                                <span className="row-action-label">
                                  {busyAction === 'remove' ? 'Removing…' : 'Remove'}
                                </span>
                              </button>
                            </Hint>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
