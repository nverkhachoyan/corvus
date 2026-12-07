import { createSseParser } from '@corvus/client/sse'
import type {
  ArtifactDto,
  ArtifactSummaryDto,
  AttemptDto,
  DueQueueDto,
  ReviewFlashcardRequest,
  ReviewFlashcardResponse,
  SubmitAttemptRequest,
} from '@corvus/shared/artifacts'
import type {
  AnnotationDto,
  AsideDto,
  BlockAnswerDto,
  BlockAskRequest,
  BlockFixRequest,
  BookDto,
  BookFixDto,
  BookFlagDto,
  CreateAnnotationRequest,
  CreateAsideRequest,
  CreateAsideResponse,
  ReadingProgressDto,
  SaveProgressRequest,
  TagCountDto,
  UpdateAnnotationRequest,
} from '@corvus/shared/books'
import type {
  CreateThreadRequest,
  ThreadDetailDto,
  ThreadDto,
  TurnRequest,
  TurnStreamEvent,
  UpdateThreadRequest,
} from '@corvus/shared/chat'
import type { ApiError, Role } from '@corvus/shared/common'
import type {
  ExplorerDto,
  ExplorerReportRequest,
  ExplorerSummaryDto,
} from '@corvus/shared/explorers'
import type {
  IngestAddRequest,
  IngestAddResult,
  IngestExtractRequest,
  IngestJobDto,
} from '@corvus/shared/ingest'
import type {
  CreateNotebookRequest,
  NotebookDto,
  NotebookFileDto,
  NotebookHomeDto,
  NotebookOverviewDto,
  StatusDto,
  UpdateNotebookRequest,
} from '@corvus/shared/notebooks'
import type {
  CreatePodcastRequest,
  PodcastDto,
  PodcastSummaryDto,
  RetryPodcastRequest,
} from '@corvus/shared/podcasts'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SettingsDto, UpdateSettingsRequest } from '@corvus/shared/settings'
import type {
  AddSourceRequest,
  FileDto,
  IndexResultDto,
  ListDto,
  SearchHitDto,
  SourceDto,
  SourceEditDetailDto,
  SourceEditDto,
  UpdateSourceRequest,
  UploadSourceRequest,
  WebsiteSourceRequest,
  WebsiteSourceResult,
} from '@corvus/shared/sources'
import type {
  CreateStudyLogRequest,
  StudyLogEntryDto,
  StudyLogQuery,
  UndoStudyLogResponse,
  UpdateStudyLogRequest,
} from '@corvus/shared/study-log'

export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

/** What every view says when the API can't be reached, whatever the browser's own wording. */
export const UNREACHABLE = "Can't reach the Corvus server."

/**
 * `fetch` that reports a dead connection plainly: the browser's TypeError ("Failed to fetch",
 * Safari's "Load failed") and the dev proxy's empty 502-504 both become `UNREACHABLE`.
 */
async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (err: unknown) {
    if (err instanceof TypeError) throw new HttpError(0, UNREACHABLE)
    throw err
  }
  if (response.status >= 502 && response.status <= 504) {
    throw new HttpError(response.status, UNREACHABLE)
  }
  return response
}

async function readErrorMessage(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      const parsed: unknown = await response.json()
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'error' in parsed &&
        typeof (parsed as ApiError).error === 'string' &&
        (parsed as ApiError).error.length > 0
      ) {
        return (parsed as ApiError).error
      }
    } catch {
      // Fall through to status text.
    }
  } else {
    try {
      const text = (await response.text()).trim()
      if (text.length > 0 && text.length < 300) {
        return text
      }
    } catch {
      // Fall through to status text.
    }
  }
  return `${response.status} ${response.statusText || 'Request failed'}`
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }
  return (await response.json()) as T
}

async function requestVoid(url: string, init?: RequestInit): Promise<void> {
  const response = await apiFetch(url, init)
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }
}

/** The base of a notebook's nested routes. */
function inNotebook(notebookId: string, path: string): string {
  return `/api/notebooks/${encodeURIComponent(notebookId)}${path}`
}

export function listNotebooks(signal?: AbortSignal): Promise<NotebookDto[]> {
  return requestJson<NotebookDto[]>('/api/notebooks', { signal })
}

export function createNotebook(body: CreateNotebookRequest): Promise<NotebookDto> {
  return requestJson<NotebookDto>('/api/notebooks', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateNotebook(id: string, body: UpdateNotebookRequest): Promise<NotebookDto> {
  return requestJson<NotebookDto>(`/api/notebooks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteNotebook(id: string): Promise<void> {
  return requestVoid(`/api/notebooks/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Sets the notebook's cover image (PNG, JPEG or WebP, up to 5 MB). */
export function uploadCover(notebookId: string, file: Blob): Promise<NotebookDto> {
  return requestJson<NotebookDto>(inNotebook(notebookId, '/cover'), {
    method: 'POST',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  })
}

export function removeCover(notebookId: string): Promise<NotebookDto> {
  return requestJson<NotebookDto>(inNotebook(notebookId, '/cover'), { method: 'DELETE' })
}

export function getNotebookOverview(
  notebookId: string,
  signal?: AbortSignal,
): Promise<NotebookOverviewDto> {
  return requestJson<NotebookOverviewDto>(inNotebook(notebookId, '/overview'), { signal })
}

export function refreshNotebookOverview(notebookId: string): Promise<NotebookOverviewDto> {
  return requestJson<NotebookOverviewDto>(inNotebook(notebookId, '/overview/refresh'), {
    method: 'POST',
  })
}

export function getNotebookHome(
  notebookId: string,
  signal?: AbortSignal,
): Promise<NotebookHomeDto> {
  return requestJson<NotebookHomeDto>(inNotebook(notebookId, '/home'), { signal })
}

export function getSettings(signal?: AbortSignal): Promise<SettingsDto> {
  return requestJson<SettingsDto>('/api/settings', { signal })
}

export function putSettings(body: UpdateSettingsRequest): Promise<SettingsDto> {
  return requestJson<SettingsDto>('/api/settings', { method: 'PUT', body: JSON.stringify(body) })
}

export function getStatus(notebookId: string, signal?: AbortSignal): Promise<StatusDto> {
  return requestJson<StatusDto>(inNotebook(notebookId, '/status'), { signal })
}

export function getBook(notebookId: string, id: string, signal?: AbortSignal): Promise<BookDto> {
  return requestJson<BookDto>(inNotebook(notebookId, `/books/${encodeURIComponent(id)}`), {
    signal,
  })
}

export function getAsides(
  notebookId: string,
  bookId: string,
  chapter: string,
  signal?: AbortSignal,
): Promise<AsideDto[]> {
  const qs = new URLSearchParams({ chapter })
  return requestJson<AsideDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/asides?${qs.toString()}`),
    { signal },
  )
}

/** Pins an aside to a block of a book (or the block holding a ref's first line). */
export function createAside(
  notebookId: string,
  bookId: string,
  body: CreateAsideRequest,
): Promise<CreateAsideResponse> {
  return requestJson<CreateAsideResponse>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/asides`),
    { method: 'POST', body: JSON.stringify(body) },
  )
}

export function deleteAside(id: string): Promise<void> {
  return requestVoid(`/api/asides/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export type AnnotationQuery = { source?: string; chapter?: string; tag?: string }

export function listAnnotations(
  notebookId: string,
  query: AnnotationQuery,
  signal?: AbortSignal,
): Promise<AnnotationDto[]> {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value) qs.set(key, value)
  return requestJson<AnnotationDto[]>(inNotebook(notebookId, `/annotations?${qs.toString()}`), {
    signal,
  })
}

export function listTags(notebookId: string, signal?: AbortSignal): Promise<TagCountDto[]> {
  return requestJson<TagCountDto[]>(inNotebook(notebookId, '/annotations/tags'), { signal })
}

export function createAnnotation(
  notebookId: string,
  body: CreateAnnotationRequest,
): Promise<AnnotationDto> {
  return requestJson<AnnotationDto>(inNotebook(notebookId, '/annotations'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateAnnotation(
  id: string,
  body: UpdateAnnotationRequest,
): Promise<AnnotationDto> {
  return requestJson<AnnotationDto>(`/api/annotations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteAnnotation(id: string): Promise<void> {
  return requestVoid(`/api/annotations/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function listStudyLog(
  notebookId: string,
  query: StudyLogQuery,
  signal?: AbortSignal,
): Promise<StudyLogEntryDto[]> {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '' && value !== false) qs.set(key, String(value))
  }
  return requestJson<StudyLogEntryDto[]>(inNotebook(notebookId, `/study-log?${qs.toString()}`), {
    signal,
  })
}

export function createStudyLogEntry(
  notebookId: string,
  body: CreateStudyLogRequest,
): Promise<StudyLogEntryDto> {
  return requestJson<StudyLogEntryDto>(inNotebook(notebookId, '/study-log'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateStudyLogEntry(
  id: string,
  body: UpdateStudyLogRequest,
): Promise<StudyLogEntryDto> {
  return requestJson<StudyLogEntryDto>(`/api/study-log/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteStudyLogEntry(id: string): Promise<void> {
  return requestVoid(`/api/study-log/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function undoStudyLogEntry(id: string): Promise<UndoStudyLogResponse> {
  return requestJson<UndoStudyLogResponse>(`/api/study-log/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
  })
}

export function getBookProgress(
  notebookId: string,
  bookId: string,
  signal?: AbortSignal,
): Promise<ReadingProgressDto[]> {
  return requestJson<ReadingProgressDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/progress`),
    { signal },
  )
}

export function saveBookProgress(
  notebookId: string,
  bookId: string,
  chapter: string,
  body: SaveProgressRequest,
): Promise<ReadingProgressDto> {
  return requestJson<ReadingProgressDto>(
    inNotebook(
      notebookId,
      `/books/${encodeURIComponent(bookId)}/progress/${encodeURIComponent(chapter)}`,
    ),
    { method: 'PUT', body: JSON.stringify(body), keepalive: true },
  )
}

/** The URL of a figure in a book, by its path inside the book (`assets/ch06/figure-6-1.png`). */
export function getBookFlags(
  notebookId: string,
  bookId: string,
  chapter: string,
  signal?: AbortSignal,
): Promise<BookFlagDto[]> {
  const qs = new URLSearchParams({ chapter })
  return requestJson<BookFlagDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/flags?${qs.toString()}`),
    { signal },
  )
}

export function setBookFlagStatus(
  notebookId: string,
  bookId: string,
  flagId: string,
  status: 'open' | 'accepted',
): Promise<{ id: string; status: string }> {
  return requestJson(
    inNotebook(
      notebookId,
      `/books/${encodeURIComponent(bookId)}/flags/${encodeURIComponent(flagId)}`,
    ),
    { method: 'POST', body: JSON.stringify({ status }) },
  )
}

/** The agent redoes a block from its page image; a proposal under the wording check. */
export function askBookBlock(
  notebookId: string,
  bookId: string,
  block: string,
  body: BlockAskRequest,
): Promise<BlockAnswerDto> {
  return requestJson(
    inNotebook(
      notebookId,
      `/books/${encodeURIComponent(bookId)}/blocks/${encodeURIComponent(block)}/ask`,
    ),
    { method: 'POST', body: JSON.stringify(body) },
  )
}

export function fixBookBlock(
  notebookId: string,
  bookId: string,
  block: string,
  body: BlockFixRequest,
): Promise<{ blockIds: string[] }> {
  return requestJson(
    inNotebook(
      notebookId,
      `/books/${encodeURIComponent(bookId)}/blocks/${encodeURIComponent(block)}/fix`,
    ),
    { method: 'POST', body: JSON.stringify(body) },
  )
}

export function getBookFixes(
  notebookId: string,
  bookId: string,
  chapter: string,
  signal?: AbortSignal,
): Promise<BookFixDto[]> {
  const qs = new URLSearchParams({ chapter })
  return requestJson<BookFixDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/fixes?${qs.toString()}`),
    { signal },
  )
}

export function undoBookFix(
  notebookId: string,
  bookId: string,
  fixId: string,
): Promise<{ blockIds: string[] }> {
  return requestJson(
    inNotebook(
      notebookId,
      `/books/${encodeURIComponent(bookId)}/fixes/${encodeURIComponent(fixId)}/undo`,
    ),
    { method: 'POST' },
  )
}

export function bookFigureUrl(notebookId: string, bookId: string, path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  return inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/${encoded}`)
}

/** One original PDF page of a book, rendered on demand. */
export function bookPageUrl(notebookId: string, bookId: string, page: number): string {
  return inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/pages/${page}`)
}

/** The original PDF of a book, served with HTTP Range support for pdf.js. */
export function bookPdfUrl(notebookId: string, bookId: string): string {
  return inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/pdf`)
}

export function listProviders(signal?: AbortSignal): Promise<ProviderDto[]> {
  return requestJson<ProviderDto[]>('/api/providers', { signal })
}

export function addSource(notebookId: string, body: AddSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(inNotebook(notebookId, '/sources'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function uploadSource(notebookId: string, body: UploadSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(inNotebook(notebookId, '/sources/upload'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function importWebsite(
  notebookId: string,
  body: WebsiteSourceRequest,
): Promise<WebsiteSourceResult> {
  return requestJson<WebsiteSourceResult>(inNotebook(notebookId, '/sources/website'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function reindexSource(id: string): Promise<IndexResultDto> {
  return requestJson<IndexResultDto>(`/api/sources/${encodeURIComponent(id)}/index`, {
    method: 'POST',
  })
}

export function updateSource(id: string, body: UpdateSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(`/api/sources/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function listThreadSourceEdits(
  threadId: string,
  signal?: AbortSignal,
): Promise<SourceEditDto[]> {
  return requestJson<SourceEditDto[]>(`/api/threads/${encodeURIComponent(threadId)}/source-edits`, {
    signal,
  })
}

export function getSourceEdit(id: string, signal?: AbortSignal): Promise<SourceEditDetailDto> {
  return requestJson<SourceEditDetailDto>(`/api/source-edits/${encodeURIComponent(id)}`, {
    signal,
  })
}

export function undoSourceEdit(id: string): Promise<SourceEditDto> {
  return requestJson<SourceEditDto>(`/api/source-edits/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
  })
}

export function removeSource(id: string): Promise<void> {
  return requestVoid(`/api/sources/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function getFile(ref: string, signal?: AbortSignal): Promise<FileDto> {
  const params = new URLSearchParams({ ref })
  return requestJson<FileDto>(`/api/files?${params.toString()}`, { signal })
}

export function listDirectory(ref: string, signal?: AbortSignal): Promise<ListDto> {
  const params = new URLSearchParams({ ref })
  return requestJson<ListDto>(`/api/list?${params.toString()}`, { signal })
}

export function listNotebookFiles(
  notebookId: string,
  signal?: AbortSignal,
): Promise<NotebookFileDto[]> {
  return requestJson<NotebookFileDto[]>(inNotebook(notebookId, '/files'), { signal })
}

export function searchSources(
  notebookId: string,
  params: {
    query: string
    roles?: Role[]
    sources?: string[]
    limit?: number
  },
  signal?: AbortSignal,
): Promise<SearchHitDto[]> {
  const qs = new URLSearchParams({ q: params.query })
  if (params.roles) {
    for (const role of params.roles) {
      qs.append('role', role)
    }
  }
  if (params.sources) {
    for (const source of params.sources) {
      qs.append('source', source)
    }
  }
  if (params.limit !== undefined) {
    qs.set('limit', String(params.limit))
  }
  return requestJson<SearchHitDto[]>(inNotebook(notebookId, `/search?${qs.toString()}`), {
    signal,
  })
}

export function listThreads(notebookId: string, signal?: AbortSignal): Promise<ThreadDto[]> {
  return requestJson<ThreadDto[]>(inNotebook(notebookId, '/threads'), { signal })
}

export function createThread(
  notebookId: string,
  body: CreateThreadRequest = {},
): Promise<ThreadDto> {
  return requestJson<ThreadDto>(inNotebook(notebookId, '/threads'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getThread(id: string, signal?: AbortSignal): Promise<ThreadDetailDto> {
  return requestJson<ThreadDetailDto>(`/api/threads/${encodeURIComponent(id)}`, { signal })
}

export function updateThread(id: string, body: UpdateThreadRequest): Promise<ThreadDto> {
  return requestJson<ThreadDto>(`/api/threads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteThread(id: string): Promise<void> {
  return requestVoid(`/api/threads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function listArtifacts(
  notebookId: string,
  signal?: AbortSignal,
): Promise<ArtifactSummaryDto[]> {
  return requestJson<ArtifactSummaryDto[]>(inNotebook(notebookId, '/artifacts'), { signal })
}

export function getArtifact(id: string, signal?: AbortSignal): Promise<ArtifactDto> {
  return requestJson<ArtifactDto>(`/api/artifacts/${encodeURIComponent(id)}`, { signal })
}

export function deleteArtifact(id: string): Promise<void> {
  return requestVoid(`/api/artifacts/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function submitAttempt(id: string, body: SubmitAttemptRequest): Promise<AttemptDto> {
  return requestJson<AttemptDto>(`/api/artifacts/${encodeURIComponent(id)}/attempts`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getDueQueue(
  notebookId: string,
  artifactId?: string,
  signal?: AbortSignal,
): Promise<DueQueueDto> {
  const query = artifactId ? `?artifactId=${encodeURIComponent(artifactId)}` : ''
  return requestJson<DueQueueDto>(inNotebook(notebookId, `/flashcards/due${query}`), { signal })
}

export function reviewFlashcardCard(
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

export function getExplorer(id: string, signal?: AbortSignal): Promise<ExplorerDto> {
  return requestJson<ExplorerDto>(`/api/explorers/${encodeURIComponent(id)}`, { signal })
}

export function listExplorers(
  notebookId: string,
  signal?: AbortSignal,
): Promise<ExplorerSummaryDto[]> {
  return requestJson<ExplorerSummaryDto[]>(inNotebook(notebookId, '/explorers'), { signal })
}

export function deleteExplorer(id: string): Promise<void> {
  return requestVoid(`/api/explorers/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function saveExplorerState(id: string, state: unknown): Promise<void> {
  return requestVoid(`/api/explorers/${encodeURIComponent(id)}/state`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
    keepalive: true,
  })
}

export function reportExplorer(threadId: string, body: ExplorerReportRequest): Promise<void> {
  return requestVoid(`/api/threads/${encodeURIComponent(threadId)}/explorer-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function streamTurn(
  threadId: string,
  body: TurnRequest,
  onEvent: (event: TurnStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch(`/api/threads/${encodeURIComponent(threadId)}/turn`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    signal,
  })
  await readTurnStream(response, onEvent)
}

/**
 * Attaches to a turn already running on the server: its events so far are replayed, then the
 * rest stream in. Aborting `signal` only detaches; the turn keeps running.
 */
export async function attachTurn(
  threadId: string,
  onEvent: (event: TurnStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch(`/api/threads/${encodeURIComponent(threadId)}/turn`, {
    headers: { Accept: 'text/event-stream' },
    signal,
  })
  await readTurnStream(response, onEvent)
}

/** Stops a running turn (the Stop button). */
export function cancelTurn(threadId: string): Promise<{ cancelled: boolean }> {
  return requestJson<{ cancelled: boolean }>(
    `/api/threads/${encodeURIComponent(threadId)}/cancel`,
    { method: 'POST' },
  )
}

async function readTurnStream(
  response: Response,
  onEvent: (event: TurnStreamEvent) => void,
): Promise<void> {
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }

  if (!response.body) {
    throw new Error('Server returned an empty stream')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = createSseParser((message) => {
    if (message.data.trim().length === 0) return
    let parsed: TurnStreamEvent
    try {
      parsed = JSON.parse(message.data) as TurnStreamEvent
    } catch {
      return
    }
    onEvent(parsed)
  })

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        parser.feed(decoder.decode(value, { stream: true }))
      }
    }
    const tail = decoder.decode()
    if (tail.length > 0) {
      parser.feed(tail)
    }
    parser.end()
  } finally {
    reader.releaseLock()
  }
}

// Books from PDFs ----------------------------------------------------------------

/**
 * Uploads a PDF as the request body and returns its new job. Uses XHR, not fetch, so a phone
 * can show how much of a large file has gone.
 */
export function uploadPdf(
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

export function listIngestJobs(signal?: AbortSignal): Promise<IngestJobDto[]> {
  return requestJson<IngestJobDto[]>('/api/ingest', { signal })
}

export function getIngestJob(id: string, signal?: AbortSignal): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(`/api/ingest/${encodeURIComponent(id)}`, { signal })
}

export function extractIngestJob(id: string, body: IngestExtractRequest): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(`/api/ingest/${encodeURIComponent(id)}/extract`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function cancelIngestJob(id: string): Promise<IngestJobDto> {
  return requestJson<IngestJobDto>(`/api/ingest/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  })
}

export function deleteIngestJob(id: string): Promise<void> {
  return requestVoid(`/api/ingest/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function addIngestJob(id: string, body: IngestAddRequest): Promise<IngestAddResult> {
  return requestJson<IngestAddResult>(`/api/ingest/${encodeURIComponent(id)}/add`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** A small image of one page of a job's PDF, for the chapter review. */
export function ingestPageUrl(jobId: string, page: number): string {
  return `/api/ingest/${encodeURIComponent(jobId)}/pages/${page}`
}

/** Starts a job that extracts one chapter of a PDF book again. */
export function reextractChapter(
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

// Podcasts -----------------------------------------------------------------------

export function listPodcasts(
  notebookId: string,
  signal?: AbortSignal,
): Promise<PodcastSummaryDto[]> {
  return requestJson<PodcastSummaryDto[]>(inNotebook(notebookId, '/podcasts'), { signal })
}

export function getPodcast(id: string, signal?: AbortSignal): Promise<PodcastDto> {
  return requestJson<PodcastDto>(`/api/podcasts/${encodeURIComponent(id)}`, { signal })
}

export function createPodcast(notebookId: string, body: CreatePodcastRequest): Promise<PodcastDto> {
  return requestJson<PodcastDto>(inNotebook(notebookId, '/podcasts'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function cancelPodcast(id: string): Promise<PodcastDto> {
  return requestJson<PodcastDto>(`/api/podcasts/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  })
}

export function retryPodcast(id: string, body: RetryPodcastRequest = {}): Promise<PodcastDto> {
  return requestJson<PodcastDto>(`/api/podcasts/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function deletePodcast(id: string): Promise<void> {
  return requestVoid(`/api/podcasts/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
