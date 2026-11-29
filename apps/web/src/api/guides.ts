import { useQuery } from '@tanstack/react-query'
import { getGuide } from './client.ts'
import { queryKeys } from './keys.ts'

/** A guide's contents (ADR-0008). It changes only when Corvus writes it, so it stays cached. */
export function useGuide(id: string | null) {
  return useQuery({
    queryKey: queryKeys.guide(id ?? ''),
    queryFn: ({ signal }) => getGuide(id ?? '', signal),
    enabled: id !== null,
    staleTime: 60_000,
  })
}
