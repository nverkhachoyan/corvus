import { queryKeys } from '@corvus/client/query-keys'
import { refBase } from '@corvus/client/refs'
import type { FileDto } from '@corvus/shared/sources'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { useNotebookId } from '../state/route.ts'
import { getFile, listDirectory, listNotebookFiles } from './client.ts'

const FILE_STALE_MS = 10_000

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

/** Reads a file through the shared cache, keyed by base ref so hover, panel and browser share it. */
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

/**
 * Reads several whole files through the same cache as `useFile`, in the order given. The result
 * keeps its identity until one of them changes.
 */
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

/**
 * Lists a folder. `version` is any string that changes when the folder may have (the source
 * tree passes its uncommitted paths and file count); a change refetches the listing.
 */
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

/** Lists all taggable files and book sections across a notebook's sources (for `@` mentions). */
export function useNotebookFiles(enabled: boolean) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.notebookFiles(notebookId),
    queryFn: ({ signal }) => listNotebookFiles(notebookId, signal),
    enabled: enabled && notebookId !== '',
    staleTime: 30_000,
  })
}
