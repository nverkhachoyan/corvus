import './add-source-form.css'
import type { AddSourceRequest, CloneSourceRequest } from '@corvus/shared/sources'
import { ChevronRight } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAddSource, useCloneSource } from '../../api/sources.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  isRepoAddress,
  parseLines,
  parseRoleGlobs,
  suggestSourceId,
} from './addSourceForm.logic.ts'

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
  const cloneMutation = useCloneSource()
  const submitting = addMutation.isPending || cloneMutation.isPending
  const cloning = isRepoAddress(path)
  const suggestedId = suggestSourceId(path)
  const id = idDraft ?? suggestedId

  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) {
      pathInputRef.current?.focus()
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const form = event.currentTarget
    setFormError(null)
    setErrorField(null)

    const trimmedId = id.trim()
    const trimmedPath = path.trim()
    if (!trimmedPath) {
      setFormError('A path or repository address is required.')
      setErrorField('path')
      pathInputRef.current?.focus()
      return
    }
    if (!trimmedId) {
      setFormError('Source ID is required.')
      setErrorField('id')
      form.querySelector<HTMLElement>('#source-id')?.focus()
      return
    }

    const parsedRoles = parseRoleGlobs(rolesText)
    if (!parsedRoles.ok) {
      setFormError(parsedRoles.error)
      setErrorField('roles')
      setMoreOpen(true)
      queueMicrotask(() => form.querySelector<HTMLElement>('#source-roles')?.focus())
      return
    }

    const ignore = parseLines(ignoreText)
    try {
      if (cloning) {
        const clone: CloneSourceRequest = { id: trimmedId, url: trimmedPath }
        if (ignore.length > 0) clone.ignore = ignore
        if (parsedRoles.roles.length > 0) clone.roles = parsedRoles.roles
        const created = await cloneMutation.mutateAsync(clone)
        onAdded(created.id)
        return
      }
      const payload: AddSourceRequest = { id: trimmedId, path: trimmedPath }
      if (kind !== '') payload.kind = kind
      if (ignore.length > 0) payload.ignore = ignore
      if (parsedRoles.roles.length > 0) payload.roles = parsedRoles.roles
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
            <Label htmlFor="source-path" className="form-label">
              Path or repository address
            </Label>
            <Input
              ref={pathInputRef}
              id="source-path"
              type="text"
              className="mono"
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
              {cloning
                ? 'A public https git repository. Corvus clones it, keeps it read-only and pulls it every hour.'
                : 'A git repository or folder on the server, or the https address of a public git repository.'}
            </span>
          </div>

          <div className="form-field">
            <Label htmlFor="source-id" className="form-label">
              ID
            </Label>
            <Input
              id="source-id"
              type="text"
              className="mono"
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
                ? cloning
                  ? 'From the repository name. Cited as '
                  : 'From the folder name. Cited as '
                : 'Lowercase letters, digits, hyphens. Cited as '}
              <code className="mono">{id || 'id'}:path</code>
            </span>
          </div>
        </div>

        <Collapsible className="source-form-more" open={moreOpen} onOpenChange={setMoreOpen}>
          <CollapsibleTrigger className="source-form-more-toggle">
            <ChevronRight size={13} aria-hidden="true" className="source-form-more-chevron" />
            <span>More options</span>
            {!moreOpen && ((!cloning && kind !== '') || ignoreText.trim() || rolesText.trim()) && (
              <span className="source-form-more-set">set</span>
            )}
          </CollapsibleTrigger>
          <CollapsibleContent className="source-form-more-panel">
            {!cloning && (
              <div className="form-field source-form-kind">
                <span id="source-kind-label" className="form-label">
                  Kind
                </span>
                <Select
                  value={kind}
                  items={KIND_OPTIONS}
                  onValueChange={(next) => {
                    if (next === '' || next === 'git' || next === 'folder') setKind(next)
                  }}
                >
                  <SelectTrigger
                    id="source-kind"
                    aria-labelledby="source-kind-label"
                    className="w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent side="bottom" align="start" sideOffset={4}>
                    {KIND_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="form-field">
              <Label htmlFor="source-ignore" className="form-label">
                Ignore globs
              </Label>
              <Textarea
                id="source-ignore"
                className="mono"
                rows={3}
                placeholder={'build/**\n*.o'}
                value={ignoreText}
                onChange={(event) => setIgnoreText(event.target.value)}
              />
              <span className="form-help">One glob per line, on top of .gitignore.</span>
            </div>

            <div className="form-field">
              <Label htmlFor="source-roles" className="form-label">
                Role globs
              </Label>
              <Textarea
                id="source-roles"
                className="mono"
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
          </CollapsibleContent>
        </Collapsible>
      </div>

      <div className="source-form-actions">
        <Button type="button" variant="ghost" disabled={submitting} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting
            ? cloning
              ? 'Cloning…'
              : 'Adding…'
            : cloning
              ? 'Clone & index'
              : 'Add & index'}
        </Button>
      </div>
    </form>
  )
}
