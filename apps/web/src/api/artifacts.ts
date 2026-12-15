import { queryKeys } from '@corvus/client/query-keys'
import type {
  AddMissedCardsRequest,
  AddMissedCardsResponse,
  ArtifactDto,
  ArtifactSummaryDto,
  AttemptDto,
  DeckProgressDto,
  DueQueueDto,
  FsrsRating,
  MissedCardsDto,
  ReviewFlashcardRequest,
  ReviewFlashcardResponse,
  SubmitAttemptRequest,
  UndoFlashcardReviewResponse,
} from '@corvus/shared/artifacts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { refreshDelay } from '../lib/dueRefresh.ts'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson, requestVoid } from './http.ts'

function listArtifacts(notebookId: string, signal?: AbortSignal): Promise<ArtifactSummaryDto[]> {
  return requestJson<ArtifactSummaryDto[]>(inNotebook(notebookId, '/artifacts'), { signal })
}

function getArtifact(id: string, signal?: AbortSignal): Promise<ArtifactDto> {
  return requestJson<ArtifactDto>(`/api/artifacts/${encodeURIComponent(id)}`, { signal })
}

function deleteArtifact(id: string): Promise<void> {
  return requestVoid(`/api/artifacts/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

function submitAttempt(id: string, body: SubmitAttemptRequest): Promise<AttemptDto> {
  return requestJson<AttemptDto>(`/api/artifacts/${encodeURIComponent(id)}/attempts`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function missedCardsPath(quizId: string): string {
  return `/api/artifacts/${encodeURIComponent(quizId)}/missed-cards`
}

function getMissedCards(quizId: string, signal?: AbortSignal): Promise<MissedCardsDto> {
  return requestJson<MissedCardsDto>(missedCardsPath(quizId), { signal })
}

function addMissedCards(quizId: string, questions: number[]): Promise<AddMissedCardsResponse> {
  const body: AddMissedCardsRequest = { questions }
  return requestJson<AddMissedCardsResponse>(missedCardsPath(quizId), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function getDueQueue(
  notebookId: string,
  artifactId?: string,
  signal?: AbortSignal,
): Promise<DueQueueDto> {
  const query = artifactId ? `?artifactId=${encodeURIComponent(artifactId)}` : ''
  return requestJson<DueQueueDto>(inNotebook(notebookId, `/flashcards/due${query}`), { signal })
}

function getDeckProgress(artifactId: string, signal?: AbortSignal): Promise<DeckProgressDto> {
  return requestJson<DeckProgressDto>(`/api/artifacts/${encodeURIComponent(artifactId)}/progress`, {
    signal,
  })
}

function reviewFlashcardCard(
  artifactId: string,
  cardIndex: number,
  body: ReviewFlashcardRequest,
): Promise<ReviewFlashcardResponse> {
  return requestJson<ReviewFlashcardResponse>(
    `/api/artifacts/${encodeURIComponent(artifactId)}/cards/${cardIndex}/review`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  )
}

function undoFlashcardReview(
  artifactId: string,
  cardIndex: number,
  reviewId: string,
): Promise<UndoFlashcardReviewResponse> {
  return requestJson<UndoFlashcardReviewResponse>(
    `/api/artifacts/${encodeURIComponent(artifactId)}/cards/${cardIndex}/reviews/${encodeURIComponent(reviewId)}`,
    { method: 'DELETE' },
  )
}

export function useArtifacts() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.artifacts(notebookId),
    queryFn: ({ signal }) => listArtifacts(notebookId, signal),
    refetchInterval: (query) => refreshDelay(query.state.data?.map((a) => a.nextDueAt) ?? []),
    refetchIntervalInBackground: true,
  })
}

export function useArtifact(id: string) {
  return useQuery({
    queryKey: queryKeys.artifact(id),
    queryFn: ({ signal }) => getArtifact(id, signal),
  })
}

export function useDueQueue(artifactId?: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.dueQueue(notebookId, artifactId),
    queryFn: ({ signal }) => getDueQueue(notebookId, artifactId, signal),
    enabled: Boolean(notebookId),
    refetchInterval: (query) => refreshDelay([query.state.data?.nextDueAt]),
    refetchIntervalInBackground: true,
  })
}

export function useDeckProgress(artifactId: string) {
  return useQuery({
    queryKey: queryKeys.deckProgress(artifactId),
    queryFn: ({ signal }) => getDeckProgress(artifactId, signal),
  })
}

export function useDeleteArtifact() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteArtifact(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.artifact(id) })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.dueQueues })
    },
  })
}

export function useSubmitAttempt(artifactId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SubmitAttemptRequest) => submitAttempt(artifactId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifact(artifactId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.activityLists })
    },
  })
}

export function useMissedCards(quizId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.missedCards(quizId),
    queryFn: ({ signal }) => getMissedCards(quizId, signal),
    enabled,
  })
}

export function useAddMissedCards(quizId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (questions: number[]) => addMissedCards(quizId, questions),
    onSuccess: ({ added: _added, ...missed }) => {
      queryClient.setQueryData<MissedCardsDto>(queryKeys.missedCards(quizId), missed)
      if (missed.deck) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.artifact(missed.deck.id) })
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.dueQueues })
    },
  })
}

export function useReviewFlashcard() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      artifactId,
      cardIndex,
      rating,
    }: {
      artifactId: string
      cardIndex: number
      rating: FsrsRating
    }) => reviewFlashcardCard(artifactId, cardIndex, { rating }),
    onSuccess: (_data, { artifactId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifact(artifactId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.dueQueues })
    },
  })
}

export function useUndoFlashcardReview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      artifactId,
      cardIndex,
      reviewId,
    }: {
      artifactId: string
      cardIndex: number
      reviewId: string
    }) => undoFlashcardReview(artifactId, cardIndex, reviewId),
    onSettled: (_data, _err, { artifactId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifact(artifactId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.dueQueues })
    },
  })
}
