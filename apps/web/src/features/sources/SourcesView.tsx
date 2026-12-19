import './sources.css'
import type { IndexResultDto, PullResultDto, SourceDto } from '@corvus/shared/sources'
import { ArrowDownToLine, FolderOpen, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import {
  usePullSource,
  useReindexSource,
  useRemoveSource,
  useUpdateSource,
} from '../../api/sources.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { formatDateTime, formatRelativeTime } from '../../lib/time.ts'
import { confirm } from '../../state/confirm.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { AddSourcePanel } from './AddSourcePanel.tsx'

function formatIndexSummary(sourceId: string, result: IndexResultDto): string {
  return `Re-indexed ${sourceId}: +${result.added} added, ~${result.updated} updated, -${result.removed} removed · ${result.chunks} chunks (${result.durationMs} ms)`
}

function formatPullSummary(sourceId: string, result: PullResultDto): string {
  if (!result.changed) return `${sourceId} is up to date.`
  const head = result.head ? ` to ${result.head.slice(0, 7)}` : ''
  const index = result.index
  if (!index) return `Pulled ${sourceId}${head}.`
  return `Pulled ${sourceId}${head}: +${index.added} added, ~${index.updated} updated, -${index.removed} removed.`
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
  const pullMutation = usePullSource()
  const removeMutation = useRemoveSource()
  const updateMutation = useUpdateSource()
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)

  async function handleEditable(sourceId: string, editable: boolean): Promise<void> {
    setNotice(null)
    try {
      await updateMutation.mutateAsync({ id: sourceId, body: { editable } })
    } catch (err: unknown) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to update ${sourceId}`,
      })
    }
  }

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

  async function handlePull(sourceId: string): Promise<void> {
    setNotice(null)
    try {
      const result = await pullMutation.mutateAsync(sourceId)
      setNotice({ kind: 'info', text: formatPullSummary(sourceId, result) })
    } catch (err: unknown) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to pull ${sourceId}`,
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
            : kind === 'git' && sources.find((s) => s.id === sourceId)?.remote
              ? "Corvus's clone of the repository will be deleted, with its index."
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
          <Button
            type="button"
            aria-expanded={formOpen}
            onClick={() => setFormOpen((prev) => !prev)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add source</span>
          </Button>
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
              No sources yet. Add files, a PDF book, a folder or a repository with{' '}
              <strong>Add source</strong>.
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
                    <th scope="col">Agent edits</th>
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
                        : pullMutation.isPending && pullMutation.variables === source.id
                          ? 'pull'
                          : removeMutation.isPending && removeMutation.variables === source.id
                            ? 'remove'
                            : null
                    const isBusy = busyAction !== null
                    return (
                      <tr key={source.id}>
                        <td className="mono cell-id">
                          <span className="cell-id-wrap">
                            <span className="cell-id-name" title={source.id}>
                              {source.id}
                            </span>
                            <Badge variant="outline" className="font-sans text-muted-foreground">
                              {source.kind === 'file' ? 'uploaded' : source.kind}
                            </Badge>
                            {source.manifest && <ManifestBadge manifest={source.manifest} />}
                            {source.remote?.error && (
                              <ErrorBadge label="pull failed" detail={source.remote.error} />
                            )}
                          </span>
                        </td>
                        <td
                          className="mono cell-path"
                          title={
                            source.remote
                              ? `${source.remote.url} · pulled ${formatRelativeTime(source.remote.pulledAt)}`
                              : source.rootPath
                          }
                        >
                          {source.remote ? (
                            <>
                              <span className="text-muted-foreground">Clone of </span>
                              {source.remote.url}
                            </>
                          ) : source.kind === 'file' ? (
                            <>
                              <span className="text-muted-foreground">Copy of </span>
                              {source.file?.path ?? 'a missing file'}
                            </>
                          ) : source.kind === 'book' ? (
                            <span className="text-muted-foreground">Kept by Corvus</span>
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
                                <span className="text-muted-foreground">
                                  {' '}
                                  · {source.git.head.slice(0, 7)}
                                </span>
                              )}
                              {source.git.uncommitted > 0 && (
                                <span className="git-dirty"> · ±{source.git.uncommitted}</span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="tabular cell-index">
                          {source.files === 1 ? '1 file' : `${source.files} files`}{' '}
                          <span className="text-muted-foreground">
                            · {source.chunks === 1 ? '1 chunk' : `${source.chunks} chunks`}
                          </span>
                        </td>
                        <td
                          className="tabular cell-time"
                          title={formatDateTime(source.lastIndexedAt) ?? 'Never indexed'}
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
                              className="text-muted-foreground"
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
                              <span>
                                <span className="cell-label">Watcher </span>
                                {source.watching ? 'Live' : 'Off'}
                              </span>
                            </span>
                          )}
                        </td>
                        <td
                          data-empty={
                            (source.kind === 'git' || source.kind === 'folder') && !source.remote
                              ? undefined
                              : 'true'
                          }
                        >
                          {source.remote ? (
                            <span
                              className="text-muted-foreground"
                              title="Corvus pulls this clone every hour, so the agent never edits it"
                            >
                              —
                            </span>
                          ) : source.kind === 'git' || source.kind === 'folder' ? (
                            <span className="edits-cell">
                              <Switch
                                checked={source.editable}
                                disabled={
                                  updateMutation.isPending &&
                                  updateMutation.variables?.id === source.id
                                }
                                aria-label={`Let the agent edit files in ${source.id}`}
                                onCheckedChange={(on) => void handleEditable(source.id, on)}
                              />
                              <span>
                                <span className="cell-label">Agent edits </span>
                                {source.editable ? 'On' : 'Off'}
                              </span>
                            </span>
                          ) : (
                            <span
                              className="text-muted-foreground"
                              title="Corvus keeps books and uploads; the agent never edits them"
                            >
                              —
                            </span>
                          )}
                        </td>
                        <td className="col-actions">
                          <div className="row-actions">
                            <Hint label="Browse" side="top">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="row-action"
                                onClick={() => openFileBrowser(`${source.id}:`)}
                                aria-label={`Browse ${source.id} files`}
                              >
                                <FolderOpen size={13} aria-hidden="true" />
                                <span className="row-action-label">Browse</span>
                              </Button>
                            </Hint>
                            {source.remote && (
                              <Hint label="Pull now" side="top">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="row-action"
                                  disabled={isBusy}
                                  aria-busy={busyAction === 'pull'}
                                  aria-label={`Pull ${source.id} now`}
                                  onClick={() => handlePull(source.id)}
                                >
                                  {busyAction === 'pull' ? (
                                    <Loader2 size={13} aria-hidden="true" className="spin" />
                                  ) : (
                                    <ArrowDownToLine size={13} aria-hidden="true" />
                                  )}
                                  <span className="row-action-label">
                                    {busyAction === 'pull' ? 'Pulling…' : 'Pull'}
                                  </span>
                                </Button>
                              </Hint>
                            )}
                            <Hint label="Re-index" side="top">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="row-action"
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
                              </Button>
                            </Hint>
                            <Hint label="Remove" side="top">
                              <Button
                                type="button"
                                variant="ghost-destructive"
                                size="sm"
                                className="row-action"
                                disabled={isBusy}
                                aria-busy={busyAction === 'remove'}
                                onClick={() => void handleRemove(source.id, source.kind)}
                                aria-label={`Remove ${source.id}`}
                              >
                                {busyAction === 'remove' ? (
                                  <Loader2 size={13} aria-hidden="true" className="spin" />
                                ) : (
                                  <Trash2 size={13} aria-hidden="true" />
                                )}
                                <span className="row-action-label">
                                  {busyAction === 'remove' ? 'Removing…' : 'Remove'}
                                </span>
                              </Button>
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

function ErrorBadge({
  label,
  detail,
  mono = false,
}: {
  label: string
  detail: string
  mono?: boolean
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="border-0 bg-transparent p-0 cursor-pointer"
            title={detail}
          />
        }
      >
        <Badge variant="destructive" className={mono ? 'font-mono' : undefined}>
          {label}
        </Badge>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="max-w-xs p-3 text-sm">
        <PopoverTitle className="sr-only">{label} details</PopoverTitle>
        <p className="m-0 break-words text-[var(--ink)]">{detail}</p>
      </PopoverContent>
    </Popover>
  )
}

function ManifestBadge({ manifest }: { manifest: NonNullable<SourceDto['manifest']> }) {
  if (manifest.error) {
    return <ErrorBadge label={`${manifest.path} ignored`} detail={manifest.error} mono />
  }
  const rules = manifest.ignore.length + manifest.roles.length
  return (
    <Badge
      variant="outline"
      className="font-mono text-muted-foreground"
      title={`${manifest.path} adds ${rules === 1 ? '1 rule' : `${rules} rules`} to this source`}
    >
      {manifest.path}
    </Badge>
  )
}
