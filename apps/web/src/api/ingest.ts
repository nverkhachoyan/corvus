import { queryKeys } from '@corvus/client/query-keys'
import type { IngestAddRequest, IngestExtractRequest, IngestJobDto } from '@corvus/shared/ingest'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addIngestJob,
  cancelIngestJob,
  deleteIngestJob,
  extractIngestJob,
  getIngestJob,
  listIngestJobs,
  reextractChapter,
  uploadPdf,
} from './client.ts'

/** How often a job is fetched while it extracts. */
export const INGEST_POLL_MS = 1_000

/** The server's PDF jobs, newest first; polled while one extracts. */
export function useIngestJobs() {
  return useQuery({
    queryKey: queryKeys.ingestJobs,
    queryFn: ({ signal }) => listIngestJobs(signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.some((j) => j.status === 'extracting') ? INGEST_POLL_MS : false,
  })
}

/** One job, polled every second while it extracts, so a reload finds it where it is. */
export function useIngestJob(id: string) {
  return useQuery({
    queryKey: queryKeys.ingestJob(id),
    queryFn: ({ signal }) => getIngestJob(id, signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.status === 'extracting' ? INGEST_POLL_MS : false,
    retry: (count, err) =>
      !(err instanceof Error && 'status' in err && err.status === 404) && count < 2,
  })
}

function useSetJob() {
  const queryClient = useQueryClient()
  return (job: IngestJobDto) => {
    queryClient.setQueryData(queryKeys.ingestJob(job.id), job)
    void queryClient.invalidateQueries({ queryKey: queryKeys.ingestJobs })
  }
}

export function useUploadPdf() {
  const setJob = useSetJob()
  return useMutation({
    mutationFn: (v: {
      file: Blob
      name: string
      onProgress?: (sent: number, total: number) => void
    }) => uploadPdf(v.file, v.name, v.onProgress),
    onSuccess: setJob,
  })
}

export function useExtractJob(id: string) {
  const setJob = useSetJob()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: IngestExtractRequest) => extractIngestJob(id, body),
    onSuccess: setJob,
    // A 409 names another job; this one may also have moved on.
    onError: () => void queryClient.invalidateQueries({ queryKey: queryKeys.ingestJob(id) }),
  })
}

export function useCancelJob(id: string) {
  const setJob = useSetJob()
  return useMutation({ mutationFn: () => cancelIngestJob(id), onSuccess: setJob })
}

export function useDeleteJob() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteIngestJob(id),
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.ingestJob(id) })
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.ingestJobs }),
  })
}

/** Adds the job's chapters as a book; the job is gone after. */
export function useAddJob(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: IngestAddRequest) => addIngestJob(id, body),
    onSuccess: (result) => {
      queryClient.removeQueries({ queryKey: queryKeys.ingestJob(id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.ingestJobs })
      void queryClient.invalidateQueries({ queryKey: queryKeys.notebooks })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status(result.notebookId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview(result.notebookId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.home(result.notebookId) })
      void queryClient.invalidateQueries({ queryKey: ['books', result.notebookId, result.bookId] })
      void queryClient.invalidateQueries({
        queryKey: ['bookFlags', result.notebookId, result.bookId],
      })
      void queryClient.invalidateQueries({ queryKey: ['asides', result.notebookId, result.bookId] })
      void queryClient.invalidateQueries({ queryKey: ['file'] })
    },
  })
}

/** Starts a job that extracts one chapter of a PDF book again. */
export function useReextractChapter(notebookId: string, bookId: string) {
  const setJob = useSetJob()
  return useMutation({
    mutationFn: (chapter: string) => reextractChapter(notebookId, bookId, chapter),
    onSuccess: setJob,
  })
}
