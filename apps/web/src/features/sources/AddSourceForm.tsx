import './add-source-form.css'
import { Collapsible } from '@base-ui/react/collapsible'
import { Select } from '@base-ui/react/select'
import type { AddSourceRequest } from '@corvus/shared'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useAddSource } from '../../api/sources.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { parseLines, parseRoleGlobs, suggestSourceId } from './addSourceForm.logic.ts'

const KIND_OPTIONS = [
  { value: '', label: 'Auto-detect' },
  { value: 'git', label: 'git' },
  { value: 'folder', label: 'folder' },
] as const

type AddSourceFormProps = {
  onAdded: (sourceId: string) => void
  onCancel: () => void
  className?: string
  /** Rendered first inside the form, such as a dialog's title bar. */
  head?: ReactNode
}

/** Path first; the id follows the folder's name until it is edited. */
export function AddSourceForm({ onAdded, onCancel, className, head }: AddSourceFormProps) {
  const [path, setPath] = useState('')
  const [idDraft, setIdDraft] = useState<string | null>(null)
  const [kind, setKind] = useState<'' | 'git' | 'folder'>('')
  const [ignoreText, setIgnoreText] = useState('')
  const [rolesText, setRolesText] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<'id' | 'path' | 'roles' | null>(null)
  const pathInputRef = useRef<HTMLInputElement | null>(null)

  const addMutation = useAddSource()
  const submitting = addMutation.isPending
  const suggestedId = suggestSourceId(path)
  const id = idDraft ?? suggestedId

  useEffect(() => {
    pathInputRef.current?.focus()
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFormError(null)
    setErrorField(null)

    const trimmedId = id.trim()
    const trimmedPath = path.trim()
    if (!trimmedPath) {
      setFormError('Root path is required.')
      setErrorField('path')
      return
    }
    if (!trimmedId) {
      setFormError('Source ID is required.')
      setErrorField('id')
      return
    }

    const parsedRoles = parseRoleGlobs(rolesText)
    if (!parsedRoles.ok) {
      setFormError(parsedRoles.error)
      setErrorField('roles')
      setMoreOpen(true)
      return
    }

    const ignore = parseLines(ignoreText)
    const payload: AddSourceRequest = { id: trimmedId, path: trimmedPath }
    if (kind !== '') payload.kind = kind
    if (ignore.length > 0) payload.ignore = ignore
    if (parsedRoles.roles.length > 0) payload.roles = parsedRoles.roles

    try {
      const created = await addMutation.mutateAsync(payload)
      onAdded(created.id)
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to add source')
    }
  }

  return (
    <form
      className={className ? `source-form ${className}` : 'source-form'}
      onSubmit={handleSubmit}
      noValidate
    >
      {head}
      <div className="source-form-body">
        {formError && (
          <StateLine id="source-form-error" error>
            {formError}
          </StateLine>
        )}

        <div className="source-form-main">
          <div className="form-field source-form-path">
            <label htmlFor="source-path" className="form-label">
              Root path
            </label>
            <input
              ref={pathInputRef}
              id="source-path"
              type="text"
              className="input mono"
              placeholder="~/projects/system-programming"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={path}
              aria-invalid={errorField === 'path' || undefined}
              aria-describedby={
                errorField === 'path' ? 'source-path-help source-form-error' : 'source-path-help'
              }
              onChange={(event) => {
                setPath(event.target.value)
                if (errorField === 'path') setErrorField(null)
              }}
              required
            />
            <span id="source-path-help" className="form-help">
              A git repository or folder on the server. Corvus only reads it.
            </span>
          </div>

          <div className="form-field">
            <label htmlFor="source-id" className="form-label">
              ID
            </label>
            <input
              id="source-id"
              type="text"
              className="input mono"
              placeholder="sysprog"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={id}
              aria-invalid={errorField === 'id' || undefined}
              aria-describedby={
                errorField === 'id' ? 'source-id-help source-form-error' : 'source-id-help'
              }
              onChange={(event) => {
                const next = event.target.value
                // Typing the suggestion back lets it follow the path again.
                setIdDraft(next === suggestedId ? null : next)
                if (errorField === 'id') setErrorField(null)
              }}
              required
            />
            <span id="source-id-help" className="form-help">
              {idDraft === null && suggestedId
                ? 'From the folder name. Cited as '
                : 'Lowercase letters, digits, hyphens. Cited as '}
              <code className="mono">{id || 'id'}:path</code>
            </span>
          </div>
        </div>

        <Collapsible.Root className="source-form-more" open={moreOpen} onOpenChange={setMoreOpen}>
          <Collapsible.Trigger className="source-form-more-toggle">
            <ChevronRight size={13} aria-hidden="true" className="source-form-more-chevron" />
            <span>More options</span>
            {!moreOpen && (kind !== '' || ignoreText.trim() || rolesText.trim()) && (
              <span className="source-form-more-set">set</span>
            )}
          </Collapsible.Trigger>
          <Collapsible.Panel className="source-form-more-panel">
            <div className="form-field source-form-kind">
              <span id="source-kind-label" className="form-label">
                Kind
              </span>
              <Select.Root
                value={kind}
                items={KIND_OPTIONS}
                onValueChange={(next) => {
                  if (next === '' || next === 'git' || next === 'folder') setKind(next)
                }}
              >
                <Select.Trigger
                  id="source-kind"
                  aria-labelledby="source-kind-label"
                  className="input input--select"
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
                        {KIND_OPTIONS.map((opt) => (
                          <Select.Item key={opt.value} value={opt.value} className="select-item">
                            <Select.ItemIndicator className="select-item-indicator">
                              <Check size={12} aria-hidden="true" />
                            </Select.ItemIndicator>
                            <Select.ItemText>{opt.label}</Select.ItemText>
                          </Select.Item>
                        ))}
                      </Select.List>
                    </Select.Popup>
                  </Select.Positioner>
                </Select.Portal>
              </Select.Root>
            </div>

            <div className="form-field">
              <label htmlFor="source-ignore" className="form-label">
                Ignore globs
              </label>
              <textarea
                id="source-ignore"
                className="textarea mono"
                rows={3}
                placeholder={'build/**\n*.o'}
                value={ignoreText}
                onChange={(event) => setIgnoreText(event.target.value)}
              />
              <span className="form-help">One glob per line, on top of .gitignore.</span>
            </div>

            <div className="form-field">
              <label htmlFor="source-roles" className="form-label">
                Role globs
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
          </Collapsible.Panel>
        </Collapsible.Root>
      </div>

      <div className="source-form-actions">
        <button type="button" className="btn btn--ghost" disabled={submitting} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={submitting}>
          {submitting ? 'Adding…' : 'Add & index'}
        </button>
      </div>
    </form>
  )
}
