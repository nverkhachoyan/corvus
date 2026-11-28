import { Select } from '@base-ui/react/select'
import type { AddSourceRequest, IndexResultDto, Role, SourceDto } from '@corvus/shared'
import { Check, ChevronDown, FolderOpen, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { addSource, reindexSource, removeSource } from '../api.ts'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { formatRelativeTime } from '../lib/time.ts'

type SourcesViewProps = {
  sources: readonly SourceDto[]
  loading: boolean
  error: string | null
  onRefresh: () => Promise<void>
  /** Opens the file browser at a source's root. */
  onBrowseSource: (sourceId: string) => void
}

function asRole(value: string): Role | null {
  return value === 'reference' || value === 'work' || value === 'progress' ? value : null
}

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
    const rawRole = line.slice(eqIdx + 1).trim()
    if (glob.length === 0) {
      return { ok: false, error: `Missing glob in role line "${line}".` }
    }
    const role = asRole(rawRole)
    if (!role) {
      return {
        ok: false,
        error: `Invalid role "${rawRole}" in "${line}". Use reference, work, or progress.`,
      }
    }
    roles.push({ glob, role })
  }

  return { ok: true, roles }
}

function formatIndexSummary(sourceId: string, result: IndexResultDto): string {
  return `Re-indexed ${sourceId}: +${result.added} added, ~${result.updated} updated, -${result.removed} removed · ${result.chunks} chunks (${result.durationMs} ms)`
}

export function SourcesView({
  sources,
  loading,
  error,
  onRefresh,
  onBrowseSource,
}: SourcesViewProps) {
  const [formOpen, setFormOpen] = useState(false)
  const [id, setId] = useState('')
  const [path, setPath] = useState('')
  const [kind, setKind] = useState<'' | 'git' | 'folder'>('')
  const [ignoreText, setIgnoreText] = useState('')
  const [rolesText, setRolesText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<'id' | 'path' | 'roles' | null>(null)
  const idInputRef = useRef<HTMLInputElement | null>(null)

  const [busyActions, setBusyActions] = useState<ReadonlyMap<string, 'reindex' | 'remove'>>(
    () => new Map(),
  )
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)

  useEffect(() => {
    if (formOpen) idInputRef.current?.focus()
  }, [formOpen])

  function setBusy(sourceId: string, action: 'reindex' | 'remove' | null): void {
    setBusyActions((prev) => {
      const next = new Map(prev)
      if (action) {
        next.set(sourceId, action)
      } else {
        next.delete(sourceId)
      }
      return next
    })
  }

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFormError(null)
    setErrorField(null)

    const trimmedId = id.trim()
    const trimmedPath = path.trim()
    if (!trimmedId) {
      setFormError('Source ID is required.')
      setErrorField('id')
      return
    }
    if (!trimmedPath) {
      setFormError('Root path is required.')
      setErrorField('path')
      return
    }

    const parsedRoles = parseRoleGlobs(rolesText)
    if (!parsedRoles.ok) {
      setFormError(parsedRoles.error)
      setErrorField('roles')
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
    setBusy(sourceId, 'reindex')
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
      setBusy(sourceId, null)
    }
  }

  function handleRemove(sourceId: string): void {
    setPendingRemove(sourceId)
  }

  async function confirmRemove(): Promise<void> {
    const sourceId = pendingRemove
    if (!sourceId) return
    setPendingRemove(null)

    setNotice(null)
    setBusy(sourceId, 'remove')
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
      setBusy(sourceId, null)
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
            onClick={() => {
              setFormOpen((prev) => !prev)
              setFormError(null)
              setErrorField(null)
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add source</span>
          </button>
        </div>

        {formOpen && (
          <form className="card source-form" onSubmit={handleAddSubmit} noValidate>
            {formError && (
              <div id="source-form-error" className="inline-alert inline-alert--error" role="alert">
                {formError}
              </div>
            )}

            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="source-id" className="form-label">
                  ID
                </label>
                <input
                  ref={idInputRef}
                  id="source-id"
                  type="text"
                  className="input mono"
                  placeholder="sysprog"
                  value={id}
                  aria-invalid={errorField === 'id' || undefined}
                  aria-describedby={
                    errorField === 'id' ? 'source-id-help source-form-error' : 'source-id-help'
                  }
                  onChange={(event) => {
                    setId(event.target.value)
                    if (errorField === 'id') setErrorField(null)
                  }}
                  required
                />
                <span id="source-id-help" className="form-help">
                  Lowercase letters, digits, hyphens.
                </span>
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
                  aria-invalid={errorField === 'path' || undefined}
                  aria-describedby={
                    errorField === 'path'
                      ? 'source-path-help source-form-error'
                      : 'source-path-help'
                  }
                  onChange={(event) => {
                    setPath(event.target.value)
                    if (errorField === 'path') setErrorField(null)
                  }}
                  required
                />
                <span id="source-path-help" className="form-help">
                  Absolute directory on the server (~/ works). Sources are always read-only.
                </span>
              </div>

              <div className="form-field">
                <span id="source-kind-label" className="form-label">
                  Kind
                </span>
                <Select.Root
                  value={kind}
                  items={[
                    { value: '', label: 'Auto-detect' },
                    { value: 'git', label: 'git' },
                    { value: 'folder', label: 'folder' },
                  ]}
                  onValueChange={(next) => {
                    if (next === '' || next === 'git' || next === 'folder') setKind(next)
                  }}
                >
                  <Select.Trigger
                    id="source-kind"
                    aria-labelledby="source-kind-label"
                    className="input input--select mono"
                  >
                    <Select.Value />
                    <Select.Icon className="select-icon">
                      <ChevronDown size={13} aria-hidden="true" />
                    </Select.Icon>
                  </Select.Trigger>
                  <Select.Portal>
                    <Select.Positioner
                      side="bottom"
                      align="start"
                      sideOffset={4}
                      className="select-positioner"
                    >
                      <Select.Popup className="select-popup">
                        <Select.List className="select-list">
                          {[
                            { value: '', label: 'Auto-detect' },
                            { value: 'git', label: 'git' },
                            { value: 'folder', label: 'folder' },
                          ].map((opt) => (
                            <Select.Item key={opt.value} value={opt.value} className="select-item">
                              <Select.ItemIndicator className="select-item-indicator">
                                <Check size={12} aria-hidden="true" />
                              </Select.ItemIndicator>
                              <Select.ItemText className="mono">{opt.label}</Select.ItemText>
                            </Select.Item>
                          ))}
                        </Select.List>
                      </Select.Popup>
                    </Select.Positioner>
                  </Select.Portal>
                </Select.Root>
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
                  aria-invalid={errorField === 'roles' || undefined}
                  aria-describedby={
                    errorField === 'roles'
                      ? 'source-roles-help source-form-error'
                      : 'source-roles-help'
                  }
                  onChange={(event) => {
                    setRolesText(event.target.value)
                    if (errorField === 'roles') setErrorField(null)
                  }}
                />
                <span id="source-roles-help" className="form-help">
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
                  setErrorField(null)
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
                    <th scope="col">Source</th>
                    <th scope="col">Root path</th>
                    <th scope="col">Branch / HEAD</th>
                    <th scope="col">Index</th>
                    <th scope="col">Updated</th>
                    <th scope="col">Watcher</th>
                    <th scope="col" className="col-actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((source) => {
                    const busyAction = busyActions.get(source.id) ?? null
                    const isBusy = busyAction !== null
                    return (
                      <tr key={source.id}>
                        <td className="mono cell-id">
                          <span className="cell-id-wrap">
                            <span>{source.id}</span>
                            <span className="kind-tag mono">{source.kind}</span>
                          </span>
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
                                <span className="git-dirty"> · ±{source.git.uncommitted}</span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="mono tabular cell-index">
                          {source.files} files{' '}
                          <span className="text-muted">· {source.chunks} chunks</span>
                        </td>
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
                              onClick={() => onBrowseSource(source.id)}
                              aria-label={`Browse ${source.id} files`}
                            >
                              <FolderOpen size={13} aria-hidden="true" />
                              <span>Browse</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              disabled={isBusy}
                              aria-busy={busyAction === 'reindex'}
                              onClick={() => handleReindex(source.id)}
                            >
                              <RefreshCw
                                size={13}
                                aria-hidden="true"
                                className={busyAction === 'reindex' ? 'spin' : undefined}
                              />
                              <span>{busyAction === 'reindex' ? 'Re-indexing…' : 'Re-index'}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm btn--danger-hover"
                              disabled={isBusy}
                              aria-busy={busyAction === 'remove'}
                              onClick={() => handleRemove(source.id)}
                              aria-label={`Remove ${source.id}`}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                              <span>{busyAction === 'remove' ? 'Removing…' : 'Remove'}</span>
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

      <ConfirmDialog
        open={pendingRemove !== null}
        title={pendingRemove ? `Remove source "${pendingRemove}"?` : ''}
        description="Indexed chunks will be removed; files on disk are never modified."
        confirmLabel="Remove"
        destructive
        onConfirm={() => void confirmRemove()}
        onCancel={() => setPendingRemove(null)}
      />
    </section>
  )
}
