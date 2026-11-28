import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared'
import { Sparkles, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { describeScope, formatScore, generatePrompt, KIND_LABEL } from '../lib/artifacts.ts'
import { formatShortAge } from '../lib/time.ts'

type LibraryPanelProps = {
  artifacts: readonly ArtifactSummaryDto[]
  loading: boolean
  error: string | null
  /** The chat whose artifacts are listed first. */
  contextThreadId: string | null
  /** The artifact being reviewed, if any. */
  activeArtifactId: string | null
  /** Where a Generate request goes, shown under the form. */
  generateHint: string
  onOpen: (artifactId: string) => void
  onDelete: (artifact: ArtifactSummaryDto) => void
  onGenerate: (prompt: string) => void
}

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
  return (
    <li className={active ? 'lib-row lib-row--active' : 'lib-row'}>
      <button
        type="button"
        className="lib-row-main"
        aria-current={active ? 'page' : undefined}
        title={`${artifact.title}\n${describeScope(artifact.scope)}`}
        onClick={() => onOpen(artifact.id)}
      >
        <span className="lib-row-kind label-mono">{KIND_LABEL[artifact.kind]}</span>
        <span className="lib-row-title">{artifact.title}</span>
        <span className="lib-row-meta mono tabular">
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
  hint,
  onGenerate,
}: {
  hint: string
  onGenerate: (prompt: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<ArtifactKind>('quiz')
  const [scope, setScope] = useState('')
  const [count, setCount] = useState('')
  const [error, setError] = useState<string | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (scope.trim().length === 0) {
      setError('Say what to cover, e.g. "this week\'s chapter 6 work".')
      return
    }
    const n = count.trim() === '' ? undefined : Number(count)
    if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 40)) {
      setError('Count must be a whole number from 1 to 40.')
      return
    }
    setError(null)
    onGenerate(generatePrompt(kind, scope, n))
    setScope('')
    setCount('')
    setOpen(false)
  }

  if (!open) {
    return (
      <div className="lib-generate">
        <button
          type="button"
          className="btn btn--ghost lib-generate-open"
          onClick={() => setOpen(true)}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>Generate a quiz or deck</span>
        </button>
      </div>
    )
  }

  return (
    <form className="lib-generate lib-generate--open" onSubmit={handleSubmit} noValidate>
      <div className="lib-generate-head">
        <span className="label-mono">GENERATE</span>
        <fieldset className="segmented">
          <legend className="sr-only">Kind</legend>
          {(['quiz', 'flashcards'] as const).map((option) => (
            <label
              key={option}
              className={
                kind === option ? 'segmented-option segmented-option--on' : 'segmented-option'
              }
            >
              <input
                type="radio"
                name="generate-kind"
                value={option}
                checked={kind === option}
                onChange={() => setKind(option)}
              />
              {option === 'quiz' ? 'Quiz' : 'Cards'}
            </label>
          ))}
        </fieldset>
      </div>
      {error && (
        <div className="inline-alert inline-alert--error" role="alert">
          {error}
        </div>
      )}
      <div className="lib-generate-fields">
        <label className="sr-only" htmlFor="gen-scope">
          Scope
        </label>
        <input
          id="gen-scope"
          type="text"
          className="input lib-generate-scope"
          placeholder="this week's chapter 6 work"
          // biome-ignore lint/a11y/noAutofocus: the form opens on request, so focus belongs here
          autoFocus
          value={scope}
          onChange={(event) => setScope(event.target.value)}
        />
        <label className="sr-only" htmlFor="gen-count">
          Count (optional)
        </label>
        <input
          id="gen-count"
          type="number"
          min={1}
          max={40}
          className="input mono tabular lib-generate-count"
          placeholder={kind === 'quiz' ? '5–8' : '10–15'}
          title="How many (optional)"
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
      </div>
      <div className="lib-generate-actions">
        <span className="lib-generate-hint">{hint}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary btn--sm">
          Generate
        </button>
      </div>
    </form>
  )
}

export function LibraryPanel({
  artifacts,
  loading,
  error,
  contextThreadId,
  activeArtifactId,
  generateHint,
  onOpen,
  onDelete,
  onGenerate,
}: LibraryPanelProps) {
  const sorted = [...artifacts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const fromThisChat = contextThreadId ? sorted.filter((a) => a.threadId === contextThreadId) : []
  const rest = sorted.filter((a) => !fromThisChat.includes(a))
  const rowProps = { onOpen, onDelete }

  return (
    <div className="library-panel">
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
              Quizzes and flashcard decks land here. Ask in chat (“quiz me on this week’s work”), or
              use Generate below.
            </p>
          </div>
        ) : (
          <>
            {fromThisChat.length > 0 && (
              <section className="lib-section" aria-label="From this chat">
                <h2 className="lib-section-label label-mono">This chat</h2>
                <ul className="lib-list">
                  {fromThisChat.map((a) => (
                    <ArtifactRow
                      key={a.id}
                      artifact={a}
                      active={a.id === activeArtifactId}
                      {...rowProps}
                    />
                  ))}
                </ul>
              </section>
            )}
            {rest.length > 0 && (
              <section className="lib-section" aria-label="Recent">
                <h2 className="lib-section-label label-mono">
                  {fromThisChat.length > 0 ? 'Other chats' : 'Recent'}
                </h2>
                <ul className="lib-list">
                  {rest.map((a) => (
                    <ArtifactRow
                      key={a.id}
                      artifact={a}
                      active={a.id === activeArtifactId}
                      {...rowProps}
                    />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
      <GenerateForm hint={generateHint} onGenerate={onGenerate} />
    </div>
  )
}
