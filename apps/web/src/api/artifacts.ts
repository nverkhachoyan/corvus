import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteArtifact, listArtifacts } from './client.ts'
import { queryKeys } from './keys.ts'

export function useArtifacts() {
  return useQuery({
    queryKey: queryKeys.artifacts,
    queryFn: ({ signal }) => listArtifacts(signal),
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
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts })
    },
  })
}
