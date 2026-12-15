import { queryKeys } from '@corvus/client/query-keys'
import type { PassageCardDto } from '@corvus/shared/artifacts'
import type {
  AsideDto,
  BlockAnswerDto,
  BlockAskRequest,
  BlockFixRequest,
  BookDto,
  BookFixDto,
  BookFlagDto,
  BookTermDto,
  CreateAsideRequest,
  CreateAsideResponse,
  DueRecallsResponse,
  DueTermsResponse,
  ReadingPlanDto,
  ReadingProgressDto,
  SaveProgressRequest,
  SectionRecallDto,
  SectionWarmupDto,
  SetReadingPlanRequest,
} from '@corvus/shared/books'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { refreshDelay, useLocalDay } from '../lib/dueRefresh.ts'
import { planDayQuery } from '../lib/time.ts'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson, requestText, requestVoid } from './http.ts'

function getBook(notebookId: string, id: string, signal?: AbortSignal): Promise<BookDto> {
  return requestJson<BookDto>(inNotebook(notebookId, `/books/${encodeURIComponent(id)}`), {
    signal,
  })
}

function getAsides(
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

function createAside(
  notebookId: string,
  bookId: string,
  body: CreateAsideRequest,
): Promise<CreateAsideResponse> {
  return requestJson<CreateAsideResponse>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/asides`),
    { method: 'POST', body: JSON.stringify(body) },
  )
}

function deleteAside(id: string): Promise<void> {
  return requestVoid(`/api/asides/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

function getBookProgress(
  notebookId: string,
  bookId: string,
  signal?: AbortSignal,
): Promise<ReadingProgressDto[]> {
  return requestJson<ReadingProgressDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/progress`),
    { signal },
  )
}

function getBookRecalls(
  notebookId: string,
  bookId: string,
  signal?: AbortSignal,
): Promise<SectionRecallDto[]> {
  return requestJson<SectionRecallDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/recalls`),
    { signal },
  )
}

function getPassageCards(
  notebookId: string,
  bookId: string,
  signal?: AbortSignal,
): Promise<PassageCardDto[]> {
  return requestJson<PassageCardDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/cards`),
    { signal },
  )
}

function getBookWarmups(
  notebookId: string,
  bookId: string,
  signal?: AbortSignal,
): Promise<SectionWarmupDto[]> {
  return requestJson<SectionWarmupDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/warmups`),
    { signal },
  )
}

function getBookTerms(
  notebookId: string,
  bookId: string,
  signal?: AbortSignal,
): Promise<BookTermDto[]> {
  return requestJson<BookTermDto[]>(
    inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/terms`),
    { signal },
  )
}

function getDueRecalls(notebookId: string, signal?: AbortSignal): Promise<DueRecallsResponse> {
  return requestJson<DueRecallsResponse>(inNotebook(notebookId, '/recalls/due'), { signal })
}

function getDueTerms(notebookId: string, signal?: AbortSignal): Promise<DueTermsResponse> {
  return requestJson<DueTermsResponse>(inNotebook(notebookId, '/terms/due'), { signal })
}

function saveBookProgress(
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

function getBookFlags(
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

function setBookFlagStatus(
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

function askBookBlock(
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

function fixBookBlock(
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

function getBookFixes(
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

function undoBookFix(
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

export function bookPageUrl(notebookId: string, bookId: string, page: number): string {
  return inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/pages/${page}`)
}

export function bookPdfUrl(notebookId: string, bookId: string): string {
  return inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/pdf`)
}

/** The book's study notes as Markdown, notes tagged `tag` only when given. */
export function studyNotesUrl(notebookId: string, bookId: string, tag: string | null): string {
  const qs = new URLSearchParams()
  if (tag) qs.set('tag', tag)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (zone) qs.set('tz', zone)
  const query = qs.size > 0 ? `?${qs.toString()}` : ''
  return inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/study-notes${query}`)
}

export function fetchStudyNotes(url: string): Promise<string> {
  return requestText(url, { headers: { Accept: 'text/markdown' } })
}

export function useBook(id: string | null) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.book(notebookId, id ?? ''),
    queryFn: ({ signal }) => getBook(notebookId, id ?? '', signal),
    enabled: id !== null && notebookId !== '',
    staleTime: 60_000,
  })
}

export function useAsides(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.asides(notebookId, bookId, chapter),
    queryFn: ({ signal }) => getAsides(notebookId, bookId, chapter, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

export function useBookProgress(bookId: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.progress(notebookId, bookId),
    queryFn: ({ signal }) => getBookProgress(notebookId, bookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
  })
}

export function useBookRecalls(bookId: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.recalls(notebookId, bookId),
    queryFn: ({ signal }) => getBookRecalls(notebookId, bookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
  })
}

/** Cards across the notebook's decks that cite a passage of the book, per paragraph cited. */
export function usePassageCards(bookId: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.passageCards(notebookId, bookId),
    queryFn: ({ signal }) => getPassageCards(notebookId, bookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
    refetchInterval: (query) =>
      refreshDelay(query.state.data?.filter((c) => !c.isDue).map((c) => c.dueAt) ?? []),
    refetchIntervalInBackground: true,
  })
}

/** The newest warm-up questions of each section of a book. */
export function useBookWarmups(bookId: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.warmups(notebookId, bookId),
    queryFn: ({ signal }) => getBookWarmups(notebookId, bookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
  })
}

/** A book's key terms, alphabetical, each placed at the paragraph that introduces it. */
export function useBookTerms(bookId: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.terms(notebookId, bookId),
    queryFn: ({ signal }) => getBookTerms(notebookId, bookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
  })
}

export function useDeleteTerm(bookId: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (termId: string) =>
      requestVoid(
        inNotebook(
          notebookId,
          `/books/${encodeURIComponent(bookId)}/terms/${encodeURIComponent(termId)}`,
        ),
        { method: 'DELETE' },
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.terms(notebookId, bookId) }),
  })
}

/** Section recalls due across the notebook's books, for Daily review and the Library. */
export function useDueRecalls() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.dueRecalls(notebookId),
    queryFn: ({ signal }) => getDueRecalls(notebookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
    refetchInterval: (query) => refreshDelay([query.state.data?.nextDueAt]),
    refetchIntervalInBackground: true,
  })
}

/** Shaky key terms due to be tested again across the notebook's books, for Daily review. */
export function useDueTerms() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.dueTerms(notebookId),
    queryFn: ({ signal }) => getDueTerms(notebookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
    refetchInterval: (query) => refreshDelay([query.state.data?.nextDueAt]),
    refetchIntervalInBackground: true,
  })
}

function getReadingPlans(notebookId: string, signal?: AbortSignal): Promise<ReadingPlanDto[]> {
  return requestJson<ReadingPlanDto[]>(
    inNotebook(notebookId, `/plans?${planDayQuery(new Date())}`),
    { signal },
  )
}

/** The notebook's reading plans as they stand today, on this device's clock. */
export function useReadingPlans() {
  const notebookId = useNotebookId()
  const day = useLocalDay()
  return useQuery({
    queryKey: queryKeys.plans(notebookId, day),
    queryFn: ({ signal }) => getReadingPlans(notebookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
  })
}

export function useSetReadingPlan(bookId: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (finishBy: string | null) => {
      const url = inNotebook(notebookId, `/books/${encodeURIComponent(bookId)}/plan`)
      return finishBy === null
        ? requestVoid(url, { method: 'DELETE' })
        : requestVoid(`${url}?${planDayQuery(new Date())}`, {
            method: 'PUT',
            body: JSON.stringify({ finishBy } satisfies SetReadingPlanRequest),
          })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.planLists }),
  })
}

export function useSaveProgress(bookId: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  const key = queryKeys.progress(notebookId, bookId)
  return useMutation({
    mutationFn: ({ chapter, body }: { chapter: string; body: SaveProgressRequest }) =>
      saveBookProgress(notebookId, bookId, chapter, body),
    onMutate: ({ chapter, body }) => {
      const opened = queryClient
        .getQueryData<ReadingProgressDto[]>(key)
        ?.find((p) => p.chapter === chapter)
        ?.opened.includes(body.file)
      // Until the saved progress has loaded, leave the cache alone: filling it would hide it.
      queryClient.setQueryData<ReadingProgressDto[]>(key, (old) => {
        if (!old) return old
        const list = old
        const current = list.find((p) => p.chapter === chapter)
        const next: ReadingProgressDto = {
          chapter,
          lastFile: body.file,
          block: body.block === undefined ? (current?.block ?? null) : body.block,
          opened: current?.opened.includes(body.file)
            ? current.opened
            : [...(current?.opened ?? []), body.file],
          scroll:
            body.scrollY === undefined
              ? (current?.scroll ?? {})
              : { ...current?.scroll, [body.file]: Math.round(body.scrollY) },
          updatedAt: new Date().toISOString(),
        }
        return [next, ...list.filter((p) => p.chapter !== chapter)]
      })
      return { opened: opened === true }
    },
    onSuccess: (saved, _vars, context) => {
      queryClient.setQueryData<ReadingProgressDto[]>(key, (old) =>
        old ? [saved, ...old.filter((p) => p.chapter !== saved.chapter)] : old,
      )
      if (!context.opened) void queryClient.invalidateQueries({ queryKey: queryKeys.planLists })
    },
  })
}

export function useCreateAside() {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ bookId, body }: { bookId: string; body: CreateAsideRequest }) =>
      createAside(notebookId, bookId, body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.asideLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.explorerLists })
    },
  })
}

export function useDeleteAside() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteAside(id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.asideLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.explorerLists })
    },
  })
}

export function useBookFlags(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
    queryFn: ({ signal }) => getBookFlags(notebookId, bookId, chapter, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

export function useSetFlagStatus(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (v: { flagId: string; status: 'open' | 'accepted' }) =>
      setBookFlagStatus(notebookId, bookId, v.flagId, v.status),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
      })
    },
  })
}

export function useAskBlock(bookId: string) {
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (v: { block: string; provider?: string; model?: string }) =>
      askBookBlock(notebookId, bookId, v.block, { provider: v.provider, model: v.model }),
  })
}

function useChapterRewritten(bookId: string, chapter: string): () => void {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
    })
    void queryClient.invalidateQueries({
      queryKey: queryKeys.bookFixes(notebookId, bookId, chapter),
    })
    void queryClient.invalidateQueries({
      queryKey: queryKeys.asides(notebookId, bookId, chapter),
    })
    void queryClient.invalidateQueries({ queryKey: queryKeys.annotationLists })
    void queryClient.invalidateQueries({ queryKey: queryKeys.book(notebookId, bookId) })
    void queryClient.invalidateQueries({
      predicate: (q) => q.queryKey[0] === 'file' && String(q.queryKey[1]).startsWith(`${bookId}:`),
    })
  }
}

export function useFixBlock(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const rewritten = useChapterRewritten(bookId, chapter)
  return useMutation({
    mutationFn: (v: { block: string; text: string; joinAbove?: boolean }) =>
      fixBookBlock(notebookId, bookId, v.block, { text: v.text, joinAbove: v.joinAbove }),
    onSettled: rewritten,
  })
}

export function useBookFixes(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.bookFixes(notebookId, bookId, chapter),
    queryFn: ({ signal }) => getBookFixes(notebookId, bookId, chapter, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

export function useUndoFix(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const rewritten = useChapterRewritten(bookId, chapter)
  return useMutation({
    mutationFn: (fixId: string) => undoBookFix(notebookId, bookId, fixId),
    onSettled: rewritten,
  })
}
