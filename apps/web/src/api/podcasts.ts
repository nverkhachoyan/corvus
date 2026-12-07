import { queryKeys } from '@corvus/client/query-keys'
import type { CreatePodcastRequest, PodcastDto, RetryPodcastRequest } from '@corvus/shared/podcasts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isPodcastRunning } from '../features/podcasts/podcast.logic.ts'
import { useNotebookId } from '../state/route.ts'
import {
  cancelPodcast,
  createPodcast,
  deletePodcast,
  getPodcast,
  listPodcasts,
  retryPodcast,
} from './client.ts'

export const PODCAST_POLL_MS = 1_500

export function usePodcasts(notebookIdOverride?: string) {
  const activeNotebookId = useNotebookId()
  const notebookId = notebookIdOverride ?? activeNotebookId
  return useQuery({
    queryKey: queryKeys.podcasts(notebookId),
    queryFn: ({ signal }) => listPodcasts(notebookId, signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.some((p) => isPodcastRunning(p.status)) ? PODCAST_POLL_MS : false,
  })
}

export function usePodcast(id: string) {
  return useQuery({
    queryKey: queryKeys.podcast(id),
    queryFn: ({ signal }) => getPodcast(id, signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data && isPodcastRunning(query.state.data.status) ? PODCAST_POLL_MS : false,
    retry: (count, err) =>
      !(err instanceof Error && 'status' in err && err.status === 404) && count < 2,
  })
}

function useSetPodcast() {
  const queryClient = useQueryClient()
  return (podcast: PodcastDto) => {
    queryClient.setQueryData(queryKeys.podcast(podcast.id), podcast)
    void queryClient.invalidateQueries({ queryKey: queryKeys.podcasts(podcast.notebookId) })
  }
}

export function useCreatePodcast(notebookIdOverride?: string) {
  const activeNotebookId = useNotebookId()
  const notebookId = notebookIdOverride ?? activeNotebookId
  const setPodcast = useSetPodcast()
  return useMutation({
    mutationFn: (body: CreatePodcastRequest) => createPodcast(notebookId, body),
    onSuccess: setPodcast,
  })
}

export function useCancelPodcast(id: string) {
  const setPodcast = useSetPodcast()
  return useMutation({
    mutationFn: () => cancelPodcast(id),
    onSuccess: setPodcast,
  })
}

export function useRetryPodcast(id: string) {
  const setPodcast = useSetPodcast()
  return useMutation({
    mutationFn: (body: RetryPodcastRequest = {}) => retryPodcast(id, body),
    onSuccess: setPodcast,
  })
}

export function useDeletePodcast() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deletePodcast(id),
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.podcast(id) })
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.podcastLists }),
  })
}
