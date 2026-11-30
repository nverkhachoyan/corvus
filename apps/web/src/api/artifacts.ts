import type { SubmitAttemptRequest } from '@corvus/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { deleteArtifact, getArtifact, listArtifacts, submitAttempt } from './client.ts'
import { queryKeys } from './keys.ts'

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

export function useDeleteArtifact() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteArtifact(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.artifact(id) })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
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
