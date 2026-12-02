import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { useLayoutEffect, useState } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useMoveLegacyModelPrefs } from '../api/settings.ts'
import { useLayoutStore } from '../state/layout.ts'
import { bindRouter } from '../state/route.ts'
import { ConfirmHost } from './ConfirmHost.tsx'
import { createQueryClient } from './queryClient.ts'
import { createAppRouter } from './router.tsx'

export function App() {
  const [queryClient] = useState(() => {
    useLayoutStore.getState().hydrate()
    return createQueryClient()
  })
  const [router] = useState(() => createAppRouter())
  useLayoutEffect(() => bindRouter(router), [router])
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delay={350} closeDelay={0}>
        <RouterProvider router={router} />
        <LegacyModelPrefs />
        <ConfirmHost />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

/** Moves the composer's pre-M19 pick into the global default, once (M19). */
function LegacyModelPrefs() {
  useMoveLegacyModelPrefs()
  return null
}
