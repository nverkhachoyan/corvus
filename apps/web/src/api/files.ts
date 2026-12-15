import { queryKeys } from '@corvus/client/query-keys'
import { refBase } from '@corvus/client/refs'
import type { NotebookFileDto } from '@corvus/shared/notebooks'
import type { FileDto, ListDto } from '@corvus/shared/sources'
import { keepPreviousData, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson } from './http.ts'

const FILE_STALE_MS = 10_000

function getFile(ref: string, signal?: AbortSignal): Promise<FileDto> {
  const params = new URLSearchParams({ ref })
  return requestJson<FileDto>(`/api/files?${params.toString()}`, { signal })
}

function listDirectory(ref: string, signal?: AbortSignal): Promise<ListDto> {
  const params = new URLSearchParams({ ref })
  return requestJson<ListDto>(`/api/list?${params.toString()}`, { signal })
}

function listNotebookFiles(
  notebookId: string,
  signal?: AbortSignal,
  q?: string,
): Promise<NotebookFileDto[]> {
  const query = q ? `?${new URLSearchParams({ q, limit: '2000' }).toString()}` : ''
  return requestJson<NotebookFileDto[]>(inNotebook(notebookId, `/files${query}`), { signal })
}

export function stripRefRange(ref: string): string {
  return refBase(ref)
}

export function parseRefLineRange(ref: string): { start: number; end: number } | null {
  const match = /#L([1-9]\d*)(?:-L?([1-9]\d*))?$/.exec(ref)
  if (!match) return null
  const start = Number(match[1])
  const end = match[2] ? Number(match[2]) : start
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null
  return { start, end }
}

/** Reads a block ref as the server resolves it, following a block its section no longer holds. */
export function useBlockFile(ref: string | null) {
  return useQuery({
    queryKey: queryKeys.file(ref ?? ''),
    queryFn: ({ signal }) => getFile(ref ?? '', signal),
    enabled: ref !== null,
    staleTime: FILE_STALE_MS,
  })
}

// Keyed by base ref (without line range) so hover, panel, and browser share cache entries.
export function useFile(ref: string | null) {
  const baseRef = ref !== null ? stripRefRange(ref) : null
  const range = useMemo(() => (ref !== null ? parseRefLineRange(ref) : null), [ref])

  const query = useQuery({
    queryKey: queryKeys.file(baseRef ?? ''),
    queryFn: ({ signal }) => getFile(baseRef ?? '', signal),
    enabled: baseRef !== null,
    staleTime: FILE_STALE_MS,
  })

  const data: FileDto | undefined = useMemo(() => {
    if (!query.data || ref === null) return undefined
    return {
      ...query.data,
      ref,
      range: range ?? query.data.range,
    }
  }, [query.data, ref, range])

  return { ...query, data }
}

type FileState = { data: FileDto | undefined; error: Error | null; isPending: boolean }

const combineFiles = (results: readonly FileState[]): FileState[] =>
  results.map((r) => ({ data: r.data, error: r.error, isPending: r.isPending }))

export function useFiles(refs: readonly string[]): FileState[] {
  return useQueries({
    queries: refs.map((ref) => ({
      queryKey: queryKeys.file(ref),
      queryFn: ({ signal }: { signal: AbortSignal }) => getFile(ref, signal),
      staleTime: FILE_STALE_MS,
    })),
    combine: combineFiles,
  })
}

export function useDirectory(ref: string | null, version?: string) {
  const queryClient = useQueryClient()
  const lastVersion = useRef(version)
  useEffect(() => {
    if (ref === null || lastVersion.current === version) return
    lastVersion.current = version
    void queryClient.invalidateQueries({ queryKey: queryKeys.directory(ref), exact: true })
  }, [queryClient, ref, version])

  return useQuery({
    queryKey: queryKeys.directory(ref ?? ''),
    queryFn: ({ signal }) => listDirectory(ref ?? '', signal),
    enabled: ref !== null,
    staleTime: FILE_STALE_MS,
  })
}

export function useNotebookFiles(enabled: boolean) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.notebookFiles(notebookId),
    queryFn: ({ signal }) => listNotebookFiles(notebookId, signal),
    enabled: enabled && notebookId !== '',
    staleTime: 30_000,
  })
}

/** The notebook's files whose ref, title or detail holds `word`; idle while it's empty. */
export function useNotebookFileFilter(word: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: [...queryKeys.notebookFiles(notebookId), word],
    queryFn: ({ signal }) => listNotebookFiles(notebookId, signal, word),
    enabled: word !== '' && notebookId !== '',
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}
