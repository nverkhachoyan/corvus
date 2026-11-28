import type { AddSourceRequest, IndexResultDto, Role, SourceDto } from '@corvus/shared'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { addSource, reindexSource, removeSource } from '../api.ts'
import { formatRelativeTime } from '../lib/time.ts'

type SourcesViewProps = {
  sources: readonly SourceDto[]
  loading: boolean
  error: string | null
  onRefresh: () => Promise<void>
}

const VALID_ROLES = new Set<Role>(['reference', 'work', 'progress'])

function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function parseRoleGlobs(
  raw: string,
): { ok: true; roles: { glob: string; role: Role }[] } | { ok: false; error: string } {
  const lines = parseLines(raw)
  const roles: { glob: string; role: Role }[] = []

  for (const line of lines) {
    const eqIdx = line.lastIndexOf('=')
    if (eqIdx === -1) {
      return {
        ok: false,
        error: `Invalid role line "${line}". Expected "glob=role" (reference, work, or progress).`,
      }
    }
    const glob = line.slice(0, eqIdx).trim()
    const role = line.slice(eqIdx + 1).trim()
    if (glob.length === 0) {
      return { ok: false, error: `Missing glob in role line "${line}".` }
    }
    if (!VALID_ROLES.has(role as Role)) {
      return {
        ok: false,
        error: `Invalid role "${role}" in "${line}". Use reference, work, or progress.`,
      }
    }
    roles.push({ glob, role: role as Role })
  }

  return { ok: true, roles }
}

function formatIndexSummary(sourceId: string, result: IndexResultDto): string {
  return `Re-indexed ${sourceId}: +${result.added} added, ~${result.updated} updated, -${result.removed} removed · ${result.chunks} chunks (${result.durationMs} ms)`
}

export function SourcesView({ sources, loading, error, onRefresh }: SourcesViewProps) {
  const [formOpen, setFormOpen] = useState(false)
  const [id, setId] = useState('')
  const [path, setPath] = useState('')
  const [kind, setKind] = useState<'' | 'git' | 'folder'>('')
  const [ignoreText, setIgnoreText] = useState('')
  const [rolesText, setRolesText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)

  function setBusy(sourceId: string, busy: boolean): void {
    setBusyIds((prev) => {
      const next = new Set(prev)
      if (busy) {
        next.add(sourceId)
      } else {
        next.delete(sourceId)
      }
      return next
    })
  }

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFormError(null)

    const trimmedId = id.trim()
    const trimmedPath = path.trim()
    if (!trimmedId) {
      setFormError('Source ID is required.')
      return
    }
    if (!trimmedPath) {
      setFormError('Root path is required.')
      return
    }

    const parsedRoles = parseRoleGlobs(rolesText)
    if (!parsedRoles.ok) {
      setFormError(parsedRoles.error)
      return
    }

    const ignore = parseLines(ignoreText)
    const payload: AddSourceRequest = {
      id: trimmedId,
      path: trimmedPath,
    }
    if (kind !== '') {
      payload.kind = kind
    }
    if (ignore.length > 0) {
      payload.ignore = ignore
    }
    if (parsedRoles.roles.length > 0) {
      payload.roles = parsedRoles.roles
    }

    setSubmitting(true)
    try {
      const created = await addSource(payload)
      setId('')
      setPath('')
      setKind('')
      setIgnoreText('')
      setRolesText('')
      setFormOpen(false)
      setNotice({ kind: 'info', text: `Added source "${created.id}".` })
      await onRefresh()
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to add source')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReindex(sourceId: string): Promise<void> {
    setNotice(null)
    setBusy(sourceId, true)
    try {
      const result = await reindexSource(sourceId)
      setNotice({ kind: 'info', text: formatIndexSummary(sourceId, result) })
      await onRefresh()
    } catch (err: unknown) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to re-index ${sourceId}`,
      })
    } finally {
      setBusy(sourceId, false)
    }
  }

  async function handleRemove(sourceId: string): Promise<void> {
    const confirmed = window.confirm(
      `Remove source "${sourceId}"? Indexed chunks will be removed; files on disk are never modified.`,
    )
    if (!confirmed) return

    setNotice(null)
    setBusy(sourceId, true)
    try {
      await removeSource(sourceId)
      setNotice({ kind: 'info', text: `Removed source "${sourceId}".` })
      await onRefresh()
    } catch (err: unknown) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Failed to remove ${sourceId}`,
      })
    } finally {
      setBusy(sourceId, false)
    }
  }

  return (
    <section className="sources-view" aria-label="Sources">
      <div className="sources-inner">
        <div className="sources-header">
          <div>
            <p className="label-mono">SOURCES</p>
            <h1 className="sources-title">Registered study sources</h1>
          </div>
          <button
            type="button"
            className="btn btn--primary"
            aria-expanded={formOpen}
            onClick={() => {
              setFormOpen((prev) => !prev)
              setFormError(null)
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add source</span>
          </button>
        </div>

        {formOpen && (
          <form className="card source-form" onSubmit={handleAddSubmit} noValidate>
            <div className="source-form-header">
              <span className="label-mono">NEW SOURCE</span>
            </div>

            {formError && (
              <div className="inline-alert inline-alert--error" role="alert">
                {formError}
              </div>
            )}

            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="source-id" className="form-label">
                  ID
                </label>
                <input
                  id="source-id"
                  type="text"
                  className="input mono"
                  placeholder="sysprog"
                  value={id}
                  onChange={(event) => setId(event.target.value)}
                  required
                />
                <span className="form-help">Lowercase letters, digits, hyphens.</span>
              </div>

              <div className="form-field form-field--wide">
                <label htmlFor="source-path" className="form-label">
                  Root path
                </label>
                <input
                  id="source-path"
                  type="text"
                  className="input mono"
                  placeholder="/home/user/projects/system-programming"
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  required
                />
                <span className="form-help">
                  Absolute directory on the server (~/ works). Sources are always read-only.
                </span>
              </div>

              <div className="form-field">
                <label htmlFor="source-kind" className="form-label">
                  Kind
                </label>
                <select
                  id="source-kind"
                  className="input mono"
                  value={kind}
                  onChange={(event) => setKind(event.target.value as '' | 'git' | 'folder')}
                >
                  <option value="">Auto-detect</option>
                  <option value="git">git</option>
                  <option value="folder">folder</option>
                </select>
              </div>
            </div>

            <div className="form-grid form-grid--two">
              <div className="form-field">
                <label htmlFor="source-ignore" className="form-label">
                  Ignore globs <span className="form-optional">(optional)</span>
                </label>
                <textarea
                  id="source-ignore"
                  className="textarea mono"
                  rows={3}
                  placeholder={'build/**\n*.o'}
                  value={ignoreText}
                  onChange={(event) => setIgnoreText(event.target.value)}
                />
                <span className="form-help">One glob per line (in addition to .gitignore).</span>
              </div>

              <div className="form-field">
                <label htmlFor="source-roles" className="form-label">
                  Role globs <span className="form-optional">(optional)</span>
                </label>
                <textarea
                  id="source-roles"
                  className="textarea mono"
                  rows={3}
                  placeholder={'book/**=reference\nexercises/**=work\nPROGRESS.md=progress'}
                  value={rolesText}
                  onChange={(event) => setRolesText(event.target.value)}
                />
                <span className="form-help">
                  One <code className="mono">glob=role</code> per line (reference, work, progress).
                </span>
              </div>
            </div>

            <div className="source-form-actions">
              <button
                type="button"
                className="btn btn--ghost"
                disabled={submitting}
                onClick={() => {
                  setFormOpen(false)
                  setFormError(null)
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={submitting}>
                {submitting ? 'Adding…' : 'Add & index'}
              </button>
            </div>
          </form>
        )}

        {notice && (
          <div
            className={
              notice.kind === 'error'
                ? 'inline-alert inline-alert--error'
                : 'inline-alert inline-alert--info'
            }
            role={notice.kind === 'error' ? 'alert' : 'status'}
          >
            {notice.text}
          </div>
        )}

        {error && (
          <div className="inline-alert inline-alert--error" role="alert">
            {error}
          </div>
        )}

        <div className="card table-card">
          {loading && sources.length === 0 ? (
            <div className="table-empty mono" role="status">
              Loading sources…
            </div>
          ) : sources.length === 0 ? (
            <div className="table-empty">
              No sources registered yet. Click <strong>Add source</strong> to index a repository or
              folder.
            </div>
          ) : (
            <div className="table-scroll">
              <table className="sources-table">
                <thead>
                  <tr>
                    <th scope="col">ID</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Root path</th>
                    <th scope="col">Branch / HEAD</th>
                    <th scope="col" className="col-num">
                      Files
                    </th>
                    <th scope="col" className="col-num">
                      Chunks
                    </th>
                    <th scope="col">Last indexed</th>
                    <th scope="col">Watching</th>
                    <th scope="col" className="col-actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((source) => {
                    const isBusy = busyIds.has(source.id)
                    return (
                      <tr key={source.id}>
                        <td className="mono cell-id">{source.id}</td>
                        <td>
                          <span className="kind-tag mono">{source.kind}</span>
                        </td>
                        <td className="mono cell-path" title={source.rootPath}>
                          {source.rootPath}
                        </td>
                        <td className="mono tabular cell-git">
                          {source.git ? (
                            <>
                              <span>{source.git.branch ?? 'detached'}</span>
                              {source.git.head && (
                                <span className="text-muted"> · {source.git.head.slice(0, 7)}</span>
                              )}
                              {source.git.uncommitted > 0 && (
                                <span className="git-dirty">
                                  {' '}
                                  · {source.git.uncommitted} uncommitted
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="mono tabular col-num">{source.files}</td>
                        <td className="mono tabular col-num">{source.chunks}</td>
                        <td
                          className="mono tabular cell-time"
                          title={source.lastIndexedAt ?? 'Never indexed'}
                        >
                          {formatRelativeTime(source.lastIndexedAt)}
                        </td>
                        <td>
                          <span className="watching-cell mono">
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
                        </td>
                        <td className="col-actions">
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              disabled={isBusy}
                              onClick={() => handleReindex(source.id)}
                            >
                              <RefreshCw size={13} aria-hidden="true" />
                              <span>{isBusy ? 'Working…' : 'Re-index'}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm btn--danger-hover"
                              disabled={isBusy}
                              onClick={() => handleRemove(source.id)}
                              aria-label={`Remove ${source.id}`}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                              <span>Remove</span>
                            </button>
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
