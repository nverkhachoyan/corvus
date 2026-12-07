import type { ThreadDto } from '@corvus/shared/chat'
import { type ModelChoice, type ResolvedModel, resolveModelChoice } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * What answers in this chat (M19). A chat starts on the notebook's resolved default; the chip
 * changes only this chat, and an existing chat starts on the choice stored with it.
 */
export function useModelSelection(params: {
  providers: readonly ProviderDto[]
  /** The notebook's default as the server resolves it. */
  defaultModel: ResolvedModel | null
  threadId: string | null
  thread: ThreadDto | undefined
  isStreamingFor: (id: string | null) => boolean
}) {
  const { providers, defaultModel, threadId, thread, isStreamingFor } = params
  // This chat's own choice; null follows the default.
  const [own, setOwn] = useState<ModelChoice | null>(null)
  const syncedThreadIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (isStreamingFor(threadId)) {
      // A new chat was just created by its first turn: keep what it was sent with.
      syncedThreadIdRef.current = threadId
      return
    }
    syncedThreadIdRef.current = null
    if (threadId === null) setOwn(null)
  }, [threadId, isStreamingFor])

  // Take the thread's stored choice once its detail loads.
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

/** The chat's own choice while its provider is installed, otherwise the default. */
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
