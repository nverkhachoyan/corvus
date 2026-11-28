import { Tooltip } from '@base-ui/react/tooltip'
import { QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { useLayoutStore } from '../state/layout.ts'
import { createQueryClient } from './queryClient.ts'
import { Shell } from './Shell.tsx'

export function App() {
  const [queryClient] = useState(() => {
    useLayoutStore.getState().hydrate()
    return createQueryClient()
  })
  return (
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider delay={350} closeDelay={0}>
        <Shell />
      </Tooltip.Provider>
    </QueryClientProvider>
  )
}
