import { Select } from '@base-ui/react/select'
import type { AddSourceRequest, Role } from '@corvus/shared'
import { Check, ChevronDown } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useAddSource } from '../../api/sources.ts'
import { StateLine } from '../../ui/StateLine.tsx'

const KIND_OPTIONS = [
  { value: '', label: 'Auto-detect' },
  { value: 'git', label: 'git' },
  { value: 'folder', label: 'folder' },
] as const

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

export function AddSourceForm({
  onAdded,
  onCancel,
}: {
  onAdded: (sourceId: string) => void
  onCancel: () => void
}) {
  const [id, setId] = useState('')
  const [path, setPath] = useState('')
  const [kind, setKind] = useState<'' | 'git' | 'folder'>('')
  const [ignoreText, setIgnoreText] = useState('')
  const [rolesText, setRolesText] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<'id' | 'path' | 'roles' | null>(null)
  const idInputRef = useRef<HTMLInputElement | null>(null)

  const addMutation = useAddSource()
  const submitting = addMutation.isPending

  useEffect(() => {
    idInputRef.current?.focus()
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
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

    try {
      const created = await addMutation.mutateAsync(payload)
      onAdded(created.id)
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to add source')
    }
  }

  return (
    <form className="card source-form" onSubmit={handleSubmit} noValidate>
      {formError && (
        <StateLine id="source-form-error" error>
          {formError}
        </StateLine>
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
              errorField === 'path' ? 'source-path-help source-form-error' : 'source-path-help'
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
              errorField === 'roles' ? 'source-roles-help source-form-error' : 'source-roles-help'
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
