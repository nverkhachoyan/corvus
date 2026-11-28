import { useQuery } from '@tanstack/react-query'
import { getStatus } from './client.ts'
import { queryKeys } from './keys.ts'

const STATUS_POLL_MS = 10_000

export function queryErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

export function useStatus() {
  return useQuery({
    queryKey: queryKeys.status,
    queryFn: ({ signal }) => getStatus(signal),
    refetchInterval: STATUS_POLL_MS,
    refetchOnWindowFocus: true,
  })
}
