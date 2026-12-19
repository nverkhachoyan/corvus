import { useOpenRef } from '../reader/useOpenRef.ts'
import './study-screens.css'
import { modelNameForId } from '@corvus/client/models'
import type { ArtifactDto } from '@corvus/shared/artifacts'
import { useCallback, useMemo } from 'react'
import { useArtifact, useDeleteArtifact } from '../../api/artifacts.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { confirm } from '../../state/confirm.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { leaveReview, navigate } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { DeckStudy } from './DeckStudy.tsx'
import { QuizStudy } from './QuizStudy.tsx'
import { BackButton, StudyScreen } from './StudyChrome.tsx'

type ReviewViewProps = {
  artifactId: string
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
export function ReviewView({ artifactId }: ReviewViewProps) {
  const statusQuery = useStatus()
  const artifactQuery = useArtifact(artifactId)
  const deleteArtifactMutation = useDeleteArtifact()

  const activeRef = useLayoutStore((s) => s.fileRef)
  const onSelectRef = useOpenRef()
  const closeRail = useLayoutStore((s) => s.closeRail)
  const openGenerate = useDialogsStore((s) => s.openGenerate)

  const providers = statusQuery.data?.providers ?? []
  const sources = statusQuery.data?.sources ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])

  const onOpenThread = useCallback(
    (threadId: string) => {
      void navigate({ view: 'chat', threadId })
      closeRail()
    },
    [closeRail],
  )

  const handleDelete = useCallback(
    async (artifact: ArtifactDto) => {
      const confirmed = await confirm({
        title: `Delete "${artifact.title}"?`,
        description:
          artifact.attempts.length > 0
            ? `This will permanently delete the item and its ${artifact.attempts.length} attempts.`
            : 'This will permanently delete the item from your library.',
        confirmLabel: 'Delete',
        destructive: true,
      })
      if (!confirmed) return
      try {
        await deleteArtifactMutation.mutateAsync(artifact.id)
        void leaveReview()
      } catch {
        // Refetched via onSettled.
      }
    },
    [deleteArtifactMutation.mutateAsync],
  )

  const artifact = artifactQuery.data ?? null
  const error = artifactQuery.error
    ? queryErrorMessage(artifactQuery.error, 'Failed to load')
    : null
  const deleteError = deleteArtifactMutation.error
    ? queryErrorMessage(deleteArtifactMutation.error, 'Failed to delete')
    : null

  if (error) {
    return (
      <StudyScreen label="Review" head={<BackButton onBack={leaveReview} />}>
        <StateLine error onRetry={() => void artifactQuery.refetch()}>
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

  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length
  const regenerate = () =>
    openGenerate(artifact.kind, scopeToTopic(artifact), {
      id: artifact.id,
      title: artifact.title,
      attemptCount: artifact.attempts.length,
      staleFiles,
    })
  const modelName = modelNameForId(artifact.model, providers)
  const studyKey = `${artifact.id}:${artifact.revision ?? 1}`

  return (
    <>
      {deleteError && (
        <StateLine className="study-state" error>
          {deleteError}
        </StateLine>
      )}
      {artifact.kind === 'quiz' ? (
        <QuizStudy
          key={studyKey}
          artifact={artifact}
          questions={artifact.payload.questions}
          onBack={leaveReview}
          onOpenThread={onOpenThread}
          modelName={modelName}
          onRegenerate={regenerate}
          onDelete={() => void handleDelete(artifact)}
          sourceIds={sourceIds}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
        />
      ) : (
        <DeckStudy
          key={studyKey}
          artifact={artifact}
          cards={artifact.payload.cards}
          onBack={leaveReview}
          onOpenThread={onOpenThread}
          modelName={modelName}
          onRegenerate={regenerate}
          onDelete={() => void handleDelete(artifact)}
          sourceIds={sourceIds}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
        />
      )}
    </>
  )
}
