import type { ThreadDto } from '@corvus/shared/chat'
import { type ModelChoice, type ResolvedModel, resolveModelChoice } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export function useModelSelection(params: {
  providers: readonly ProviderDto[]
  defaultModel: ResolvedModel | null
  threadId: string | null
  thread: ThreadDto | undefined
  isStreamingFor: (id: string | null) => boolean
}) {
  const { providers, defaultModel, threadId, thread, isStreamingFor } = params
  const [own, setOwn] = useState<ModelChoice | null>(null)
  const syncedThreadIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (isStreamingFor(threadId)) {
      // Keep the choice used for the first turn on a newly created thread.
      syncedThreadIdRef.current = threadId
      return
    }
    syncedThreadIdRef.current = null
    if (threadId === null) setOwn(null)
  }, [threadId, isStreamingFor])

  useEffect(() => {
    if (threadId === null || !thread || thread.id !== threadId) return
    if (syncedThreadIdRef.current === threadId) return
    syncedThreadIdRef.current = threadId
    setOwn(
      thread.provider
        ? {
            provider: thread.provider,
            model: thread.model ?? 'default',
            effort: thread.effort ?? 'default',
            fastMode: thread.fastMode,
          }
        : null,
    )
  }, [threadId, thread])

  const choice = useMemo(
    () => effectiveChoice(own, defaultModel, providers),
    [own, defaultModel, providers],
  )
  const activeProvider = providers.find((p) => p.id === choice?.provider && p.available) ?? null

  const choose = useCallback((next: ModelChoice) => setOwn(next), [])

  return {
    choice,
    providerId: choice?.provider ?? null,
    model: choice?.model ?? 'default',
    effort: choice?.effort ?? 'default',
    fastMode: choice?.fastMode ?? false,
    activeProvider,
    choose,
  }
}

function effectiveChoice(
  own: ModelChoice | null,
  defaultModel: ResolvedModel | null,
  providers: readonly ProviderDto[],
): ModelChoice | null {
  if (own) {
    const resolved = resolveModelChoice([{ level: 'chat', choice: own }], providers)
    if (resolved?.level === 'chat') return resolved.choice
  }
  return defaultModel?.choice ?? null
}
