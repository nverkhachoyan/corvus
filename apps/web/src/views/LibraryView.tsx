import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared'
import { Play, Sparkles, Trash2 } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { deleteArtifact, listArtifacts } from '../api.ts'
import { describeScope, formatScore, generatePrompt, KIND_LABEL } from '../lib/artifacts.ts'
import { formatRelativeTime } from '../lib/time.ts'

type LibraryViewProps = {
  onOpen: (artifactId: string) => void
  onOpenThread: (threadId: string) => void
  /** Starts a new chat that asks the agent to generate. */
  onGenerate: (prompt: string) => void
}

export function LibraryView({ onOpen, onOpenThread, onGenerate }: LibraryViewProps) {
  const [artifacts, setArtifacts] = useState<ArtifactSummaryDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [kind, setKind] = useState<ArtifactKind>('quiz')
  const [scope, setScope] = useState('')
  const [count, setCount] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setArtifacts(await listArtifacts(signal))
      setError(null)
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Failed to load the library')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  function handleGenerate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (scope.trim().length === 0) {
      setFormError('Say what to cover, e.g. "this week\'s chapter 6 work".')
      return
    }
    const n = count.trim() === '' ? undefined : Number(count)
    if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 40)) {
      setFormError('Count must be a whole number from 1 to 40.')
      return
    }
    onGenerate(generatePrompt(kind, scope, n))
  }

  async function handleDelete(artifact: ArtifactSummaryDto): Promise<void> {
    const extra = artifact.attemptCount > 0 ? ` and its ${artifact.attemptCount} attempts` : ''
    if (!window.confirm(`Delete "${artifact.title}"${extra}?`)) return
    try {
      await deleteArtifact(artifact.id)
      await refresh()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete')
    }
  }

  return (
    <section className="sources-view" aria-label="Library">
      <div className="sources-inner">
        <div className="sources-header">
          <div>
            <p className="label-mono">LIBRARY</p>
            <h1 className="sources-title">Quizzes and flashcards</h1>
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
            <Sparkles size={14} aria-hidden="true" />
            <span>Generate</span>
          </button>
        </div>

        {formOpen && (
          <form className="card source-form" onSubmit={handleGenerate} noValidate>
            <div className="source-form-header">
              <span className="label-mono">NEW ARTIFACT</span>
            </div>
            {formError && (
              <div className="inline-alert inline-alert--error" role="alert">
                {formError}
              </div>
            )}
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="gen-kind" className="form-label">
                  Kind
                </label>
                <select
                  id="gen-kind"
                  className="input mono"
                  value={kind}
                  onChange={(event) =>
                    setKind(event.target.value === 'flashcards' ? 'flashcards' : 'quiz')
                  }
                >
                  <option value="quiz">Quiz</option>
                  <option value="flashcards">Flashcards</option>
                </select>
              </div>
              <div className="form-field form-field--wide">
                <label htmlFor="gen-scope" className="form-label">
                  Scope
                </label>
                <input
                  id="gen-scope"
                  type="text"
                  className="input"
                  placeholder="this week's chapter 6 work"
                  value={scope}
                  onChange={(event) => setScope(event.target.value)}
                />
                <span className="form-help">
                  A time span, chapter, topic or ref. The agent finds and reads the material.
                </span>
              </div>
              <div className="form-field">
                <label htmlFor="gen-count" className="form-label">
                  Count <span className="form-optional">(optional)</span>
                </label>
                <input
                  id="gen-count"
                  type="number"
                  min={1}
                  max={40}
                  className="input mono tabular"
                  placeholder={kind === 'quiz' ? '5–8' : '10–15'}
                  value={count}
                  onChange={(event) => setCount(event.target.value)}
                />
              </div>
            </div>
            <div className="source-form-actions">
              <span className="form-help library-form-note">
                Runs as a new chat, so you can watch it work and ask for changes.
              </span>
              <button type="button" className="btn btn--ghost" onClick={() => setFormOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn--primary">
                Generate in chat
              </button>
            </div>
          </form>
        )}

        {error && (
          <div className="inline-alert inline-alert--error" role="alert">
            {error}
          </div>
        )}

        <div className="card table-card">
          {loading && artifacts.length === 0 ? (
            <div className="table-empty mono" role="status">
              Loading library…
            </div>
          ) : artifacts.length === 0 ? (
            <div className="table-empty">
              Nothing here yet. Click <strong>Generate</strong>, or ask in chat: “quiz me on this
              week’s work”.
            </div>
          ) : (
            <div className="table-scroll">
              <table className="sources-table">
                <thead>
                  <tr>
                    <th scope="col">Kind</th>
                    <th scope="col">Title</th>
                    <th scope="col" className="col-num">
                      Items
                    </th>
                    <th scope="col">Scope</th>
                    <th scope="col" className="col-num">
                      Files
                    </th>
                    <th scope="col">Model</th>
                    <th scope="col">Created</th>
                    <th scope="col" className="col-num">
                      Last score
                    </th>
                    <th scope="col" className="col-actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {artifacts.map((artifact) => (
                    <tr key={artifact.id}>
                      <td>
                        <span className="kind-tag mono">{KIND_LABEL[artifact.kind]}</span>
                      </td>
                      <td className="cell-title">
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => onOpen(artifact.id)}
                        >
                          {artifact.title}
                        </button>
                      </td>
                      <td className="mono tabular col-num">{artifact.itemCount}</td>
                      <td className="mono cell-path" title={describeScope(artifact.scope)}>
                        {describeScope(artifact.scope)}
                      </td>
                      <td className="mono tabular col-num">{artifact.files}</td>
                      <td className="mono cell-model">{artifact.model}</td>
                      <td className="mono tabular cell-time" title={artifact.createdAt}>
                        {artifact.threadId ? (
                          <button
                            type="button"
                            className="link-button link-button--muted"
                            title="Open the chat that made it"
                            onClick={() => artifact.threadId && onOpenThread(artifact.threadId)}
                          >
                            {formatRelativeTime(artifact.createdAt)}
                          </button>
                        ) : (
                          formatRelativeTime(artifact.createdAt)
                        )}
                      </td>
                      <td className="mono tabular col-num">
                        {artifact.kind === 'quiz' ? formatScore(artifact.lastScore) : '—'}
                      </td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => onOpen(artifact.id)}
                          >
                            <Play size={13} aria-hidden="true" />
                            <span>{artifact.kind === 'quiz' ? 'Take' : 'Review'}</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm btn--danger-hover"
                            onClick={() => handleDelete(artifact)}
                            aria-label={`Delete ${artifact.title}`}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
