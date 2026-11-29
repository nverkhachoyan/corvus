import type { FileDto } from '@corvus/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { getFile, listDirectory } from './client.ts'
import { queryKeys } from './keys.ts'

const FILE_STALE_MS = 10_000

export function stripRefRange(ref: string): string {
  const hashIdx = ref.indexOf('#')
  return hashIdx >= 0 ? ref.slice(0, hashIdx) : ref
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
