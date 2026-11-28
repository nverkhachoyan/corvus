import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared'
import { Layers, ListChecks, Sparkles, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { describeScope, formatScore, generatePrompt, KIND_LABEL } from '../lib/artifacts.ts'
import { formatShortAge } from '../lib/time.ts'

type LibraryPanelProps = {
  artifacts: readonly ArtifactSummaryDto[]
  loading: boolean
  error: string | null
  /** The artifact being reviewed, if any. */
  activeArtifactId: string | null
  /** Where a Generate request goes, shown under the form. */
  generateHint: string
  onOpen: (artifactId: string) => void
  onDelete: (artifact: ArtifactSummaryDto) => void
  onGenerate: (prompt: string) => void
}

/** Scope used when the form is sent empty: the most common request. */
const DEFAULT_SCOPE = "this week's work"

const TOOLS = [
  { kind: 'quiz', label: 'Quiz', hint: 'Multiple choice, graded', Icon: ListChecks },
  { kind: 'flashcards', label: 'Flashcards', hint: 'Front and back, one at a time', Icon: Layers },
] as const

const KIND_ICON = { quiz: ListChecks, flashcards: Layers } as const

function describeItems(artifact: ArtifactSummaryDto): string {
  if (artifact.kind === 'flashcards') return `${artifact.itemCount} cards`
  const score = artifact.attemptCount > 0 ? formatScore(artifact.lastScore) : 'not taken'
  return `${artifact.itemCount} questions · ${score}`
}

function ArtifactRow({
  artifact,
  active,
  onOpen,
  onDelete,
}: {
  artifact: ArtifactSummaryDto
  active: boolean
  onOpen: (artifactId: string) => void
  onDelete: (artifact: ArtifactSummaryDto) => void
}) {
  const Icon = KIND_ICON[artifact.kind]
  return (
    <li className={active ? 'lib-row lib-row--active' : 'lib-row'}>
      <button
        type="button"
        className="lib-row-main"
        aria-current={active ? 'page' : undefined}
        title={`${artifact.title}\n${describeScope(artifact.scope)}`}
        onClick={() => onOpen(artifact.id)}
      >
        <span className="lib-row-icon" aria-hidden="true">
          <Icon size={15} />
        </span>
        <span className="lib-row-title">{artifact.title}</span>
        <span className="lib-row-meta mono tabular">
          <span className="sr-only">{KIND_LABEL[artifact.kind]}: </span>
          {describeItems(artifact)} · {formatShortAge(artifact.createdAt)}
        </span>
      </button>
      <button
        type="button"
        className="btn btn--ghost btn--icon btn--danger-hover lib-row-delete"
        aria-label={`Delete ${artifact.title}`}
        title="Delete"
        onClick={() => onDelete(artifact)}
      >
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </li>
  )
}

function GenerateForm({
  kind,
  hint,
  onGenerate,
  onClose,
}: {
  kind: ArtifactKind
  hint: string
  onGenerate: (prompt: string) => void
  onClose: () => void
}) {
  const [scope, setScope] = useState('')
  const [count, setCount] = useState('')
  const [error, setError] = useState<string | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const n = count.trim() === '' ? undefined : Number(count)
    if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 40)) {
      setError('Count must be a whole number from 1 to 40.')
      return
    }
    onGenerate(generatePrompt(kind, scope.trim() || DEFAULT_SCOPE, n))
    onClose()
  }

  return (
    <form
      id="lib-generate-form"
      className="lib-generate"
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
      noValidate
    >
      {error && (
        <div className="inline-alert inline-alert--error" role="alert">
          {error}
        </div>
      )}
      <div className="lib-generate-fields">
        <label className="sr-only" htmlFor="gen-scope">
          What to cover
        </label>
        <input
          id="gen-scope"
          type="text"
          className="input"
          placeholder={`What to cover: ${DEFAULT_SCOPE}`}
          // biome-ignore lint/a11y/noAutofocus: the form opens on request, so focus belongs here
          autoFocus
          value={scope}
          onChange={(event) => setScope(event.target.value)}
        />
        <label className="sr-only" htmlFor="gen-count">
          How many (optional)
        </label>
        <input
          id="gen-count"
          type="number"
          min={1}
          max={40}
          className="input mono tabular"
          placeholder={kind === 'quiz' ? '5–8' : '10–15'}
          title="How many (optional)"
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
      </div>
      <div className="lib-generate-actions">
        <span className="lib-generate-hint">A chapter, topic, time span or ref. {hint}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary btn--sm">
          <Sparkles size={13} aria-hidden="true" />
          <span>Generate</span>
        </button>
      </div>
    </form>
  )
}

export function LibraryPanel({
  artifacts,
  loading,
  error,
  activeArtifactId,
  generateHint,
  onOpen,
  onDelete,
  onGenerate,
}: LibraryPanelProps) {
  const [openKind, setOpenKind] = useState<ArtifactKind | null>(null)
  const sorted = [...artifacts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  return (
    <div className="library-panel">
      <div className="lib-tools">
        <div className="lib-tool-grid">
          {TOOLS.map(({ kind, label, hint, Icon }) => {
            const open = openKind === kind
            return (
              <button
                key={kind}
                type="button"
                className={open ? 'lib-tool lib-tool--open' : 'lib-tool'}
                aria-expanded={open}
                aria-controls={open ? 'lib-generate-form' : undefined}
                onClick={() => setOpenKind(open ? null : kind)}
              >
                <span className="lib-tool-icon" aria-hidden="true">
                  <Icon size={16} />
                </span>
                <span className="lib-tool-text">
                  <span className="lib-tool-label">{label}</span>
                  <span className="lib-tool-hint">{hint}</span>
                </span>
              </button>
            )
          })}
        </div>
        {openKind && (
          <GenerateForm
            key={openKind}
            kind={openKind}
            hint={generateHint}
            onGenerate={onGenerate}
            onClose={() => setOpenKind(null)}
          />
        )}
      </div>
      <div className="library-panel-scroll">
        {error && (
          <div className="inline-alert inline-alert--error" role="alert">
            {error}
          </div>
        )}
        {loading && artifacts.length === 0 ? (
          <p className="panel-state mono" role="status">
            Loading library…
          </p>
        ) : artifacts.length === 0 ? (
          <div className="library-empty">
            <p className="label-mono">LIBRARY</p>
            <p>
              Quizzes and flashcard decks land here. Pick a tool above, or ask in chat (“quiz me on
              this week’s work”).
            </p>
          </div>
        ) : (
          <ul className="lib-list" aria-label="Quizzes and decks, newest first">
            {sorted.map((a) => (
              <ArtifactRow
                key={a.id}
                artifact={a}
                active={a.id === activeArtifactId}
                onOpen={onOpen}
                onDelete={onDelete}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
