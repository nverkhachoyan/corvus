import { QueryClient } from '@tanstack/react-query'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Local server reached over loopback, SSH tunnel or Tailscale: ignore navigator.onLine.
        networkMode: 'always',
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: {
        networkMode: 'always',
        retry: false,
      },
    },
  })
}
