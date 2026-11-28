import type { ArtifactDto, ArtifactKind } from '@corvus/shared'
import { ArrowLeft } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { getArtifact } from '../api.ts'
import { DeckStudy } from './review/DeckStudy.tsx'
import { QuizStudy } from './review/QuizStudy.tsx'
import type { RefProps } from './review/StudyChrome.tsx'

type ReviewViewProps = RefProps & {
  artifactId: string
  onTitleChange: (title: string | null) => void
  onOpenThread: (threadId: string) => void
  /** Leaves Review for the chat or page you were on before. */
  onBack: () => void
  /** An attempt was stored, so the library's last score changed. */
  onAttemptSubmitted: () => void
  /** Opens Generate dialog prefilled with this artifact's scope to regenerate against live files. */
  onRegenerate: (kind: ArtifactKind, topic: string) => void
}

function scopeToTopic(artifact: ArtifactDto): string {
  if (artifact.scope.refs && artifact.scope.refs.length > 0) {
    return artifact.scope.refs.join(', ')
  }
  if (artifact.scope.query) return artifact.scope.query
  if (artifact.provenance.length > 0) {
    return artifact.provenance.map((p) => `${p.sourceId}:${p.path}`).join(', ')
  }
  return artifact.title
}

/** Takes a quiz or studies a deck, one question or card at a time. */
export function ReviewView({
  artifactId,
  sourceIds,
  activeRef,
  onSelectRef,
  onTitleChange,
  onOpenThread,
  onBack,
  onAttemptSubmitted,
  onRegenerate,
}: ReviewViewProps) {
  const [artifact, setArtifact] = useState<ArtifactDto | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getArtifact(artifactId, signal)
        setArtifact(next)
        setError(null)
        onTitleChange(next.title)
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Failed to load')
      }
    },
    [artifactId, onTitleChange],
  )

  useEffect(() => {
    setArtifact(null)
    const controller = new AbortController()
    void load(controller.signal)
    return () => {
      controller.abort()
      onTitleChange(null)
    }
  }, [load, onTitleChange])

  const handleSubmitted = useCallback(() => {
    void load()
    onAttemptSubmitted()
  }, [load, onAttemptSubmitted])

  if (error) {
    return (
      <section className="study" aria-label="Review">
        <div className="study-body">
          <div className="study-col study-content">
            <div className="inline-alert inline-alert--error" role="alert">
              {error}
            </div>
            <div>
              <button type="button" className="btn btn--ghost" onClick={onBack}>
                <ArrowLeft size={14} aria-hidden="true" />
                <span>Back</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    )
  }

  if (!artifact) {
    return (
      <section className="study" aria-label="Review">
        <p className="study-state" role="status">
          Loading…
        </p>
      </section>
    )
  }

  const regenerate = () => onRegenerate(artifact.kind, scopeToTopic(artifact))

  return artifact.kind === 'quiz' ? (
    <QuizStudy
      key={artifact.id}
      artifact={artifact}
      questions={artifact.payload.questions}
      onBack={onBack}
      onOpenThread={onOpenThread}
      onRegenerate={regenerate}
      onSubmitted={handleSubmitted}
      sourceIds={sourceIds}
      activeRef={activeRef}
      onSelectRef={onSelectRef}
    />
  ) : (
    <DeckStudy
      key={artifact.id}
      artifact={artifact}
      cards={artifact.payload.cards}
      onBack={onBack}
      onOpenThread={onOpenThread}
      onRegenerate={regenerate}
      sourceIds={sourceIds}
      activeRef={activeRef}
      onSelectRef={onSelectRef}
    />
  )
}
