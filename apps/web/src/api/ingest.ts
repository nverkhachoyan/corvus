import { queryKeys } from '@corvus/client/query-keys'
import type { ApiError } from '@corvus/shared/common'
import type {
  IngestAddRequest,
  IngestAddResult,
  IngestExtractRequest,
  IngestJobDto,
} from '@corvus/shared/ingest'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { HttpError, inNotebook, requestJson, requestVoid, UNREACHABLE } from './http.ts'

const INGEST_POLL_MS = 1_000

// Uses XHR instead of fetch to report upload progress for large PDFs.
function uploadPdf(
  file: Blob,
  name: string,
  onProgress?: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<IngestJobDto> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/ingest?name=${encodeURIComponent(name)}`)
    xhr.setRequestHeader('Content-Type', 'application/pdf')
    xhr.setRequestHeader('Accept', 'application/json')
    xhr.responseType = 'text'
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded, e.total)
    }
    xhr.onerror = () => reject(new HttpError(0, UNREACHABLE))
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // Not JSON: the status says what happened.
      }
      if (xhr.status >= 200 && xhr.status < 300 && body !== null) {
        resolve(body as IngestJobDto)
        return
      }
      if (xhr.status >= 502 && xhr.status <= 504) {
        reject(new HttpError(xhr.status, UNREACHABLE))
        return
      }
      const error =
        typeof body === 'object' && body !== null && 'error' in body
          ? String((body as ApiError).error)
          : `${xhr.status} ${xhr.statusText || 'Upload failed'}`
      reject(new HttpError(xhr.status, error))
    }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(file)
  })
}

function listIngestJobs(signal?: AbortSignal): Promise<IngestJobDto[]> {
  return requestJson<IngestJobDto[]>('/api/ingest', { signal })
}

function getIngestJob(id: string, signal?: AbortSignal): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(`/api/ingest/${encodeURIComponent(id)}`, { signal })
}

function extractIngestJob(id: string, body: IngestExtractRequest): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(`/api/ingest/${encodeURIComponent(id)}/extract`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function cancelIngestJob(id: string): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(`/api/ingest/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  })
}

function deleteIngestJob(id: string): Promise<void> {
  return requestVoid(`/api/ingest/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

function addIngestJob(id: string, body: IngestAddRequest): Promise<IngestAddResult> {
  return requestJson<IngestAddResult>(`/api/ingest/${encodeURIComponent(id)}/add`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function ingestPageUrl(jobId: string, page: number): string {
  return `/api/ingest/${encodeURIComponent(jobId)}/pages/${page}`
}

function reextractChapter(
  notebookId: string,
  bookId: string,
  chapter: string,
): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(
    inNotebook(
      notebookId,
      `/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapter)}/reextract`,
    ),
    { method: 'POST' },
  )
}

export function useIngestJobs() {
  return useQuery({
    queryKey: queryKeys.ingestJobs,
    queryFn: ({ signal }) => listIngestJobs(signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.some((j) => j.status === 'extracting') ? INGEST_POLL_MS : false,
  })
}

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

export function useReextractChapter(notebookId: string, bookId: string) {
  const setJob = useSetJob()
  return useMutation({
    mutationFn: (chapter: string) => reextractChapter(notebookId, bookId, chapter),
    onSuccess: setJob,
  })
}
