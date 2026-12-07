import { queryKeys } from '@corvus/client/query-keys'
import type { FsrsRating, SubmitAttemptRequest } from '@corvus/shared/artifacts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  deleteArtifact,
  getArtifact,
  getDueQueue,
  listArtifacts,
  reviewFlashcardCard,
  submitAttempt,
} from './client.ts'

export function useArtifacts() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.artifacts(notebookId),
    queryFn: ({ signal }) => listArtifacts(notebookId, signal),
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
