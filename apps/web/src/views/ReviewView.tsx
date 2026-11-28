import type { ArtifactDto, ArtifactKind, ProviderDto } from '@corvus/shared'
import { useCallback, useEffect, useState } from 'react'
import { getArtifact } from '../api.ts'
import { StateLine } from '../components/StateLine.tsx'
import { modelNameForId } from '../lib/prefs.ts'
import { DeckStudy } from './review/DeckStudy.tsx'
import { QuizStudy } from './review/QuizStudy.tsx'
import { BackButton, type RefProps, StudyScreen } from './review/StudyChrome.tsx'

type ReviewViewProps = RefProps & {
  artifactId: string
  /** Installed providers, to name the model that made it. */
  providers: readonly ProviderDto[]
  onOpenThread: (threadId: string) => void
  /** Leaves Review for the chat or page you were on before. */
  onBack: () => void
  /** An attempt was stored, so the library's last score changed. */
  onAttemptSubmitted: () => void
  /** Opens Generate dialog prefilled with this artifact's scope to regenerate against live files. */
  onRegenerate: (kind: ArtifactKind, topic: string) => void
  onDelete: (artifact: ArtifactDto) => void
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
  providers,
  sourceIds,
  activeRef,
  onSelectRef,
  onOpenThread,
  onBack,
  onAttemptSubmitted,
  onRegenerate,
  onDelete,
}: ReviewViewProps) {
  const [artifact, setArtifact] = useState<ArtifactDto | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getArtifact(artifactId, signal)
        setArtifact(next)
        setError(null)
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Failed to load')
      }
    },
    [artifactId],
  )

  useEffect(() => {
    setArtifact(null)
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const handleSubmitted = useCallback(() => {
    void load()
    onAttemptSubmitted()
  }, [load, onAttemptSubmitted])

  if (error) {
    return (
      <StudyScreen label="Review" head={<BackButton onBack={onBack} />}>
        <StateLine error onRetry={() => void load()}>
          {error}
        </StateLine>
      </StudyScreen>
    )
  }

  if (!artifact) {
    return (
      <section className="study" aria-label="Review">
        <StateLine className="study-state">Loading…</StateLine>
      </section>
    )
  }

  const regenerate = () => onRegenerate(artifact.kind, scopeToTopic(artifact))
  const modelName = modelNameForId(artifact.model, providers)

  return artifact.kind === 'quiz' ? (
    <QuizStudy
      key={artifact.id}
      artifact={artifact}
      questions={artifact.payload.questions}
      onBack={onBack}
      onOpenThread={onOpenThread}
      modelName={modelName}
      onRegenerate={regenerate}
      onDelete={() => onDelete(artifact)}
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
      modelName={modelName}
      onRegenerate={regenerate}
      onDelete={() => onDelete(artifact)}
      sourceIds={sourceIds}
      activeRef={activeRef}
      onSelectRef={onSelectRef}
    />
  )
}
