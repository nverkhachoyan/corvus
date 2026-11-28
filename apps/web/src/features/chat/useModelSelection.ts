import type { ProviderDto, ThreadDto } from '@corvus/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  readModelPrefs,
  resolvePrefsForProvider,
  resolveProvider,
  writeModelPrefs,
} from '../../lib/prefs.ts'

export function useModelSelection(params: {
  providers: readonly ProviderDto[]
  threadId: string | null
  thread: ThreadDto | undefined
  isStreamingFor: (id: string | null) => boolean
}) {
  const { providers, threadId, thread, isStreamingFor } = params
  const [prefs, setPrefs] = useState(readModelPrefs)
  const syncedThreadIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (isStreamingFor(threadId)) {
      syncedThreadIdRef.current = threadId
      return
    }
    syncedThreadIdRef.current = null
    if (threadId === null) {
      setPrefs(readModelPrefs())
    }
  }, [threadId, isStreamingFor])

  // Sync saved model prefs when a thread's detail finishes loading.
  useEffect(() => {
    if (threadId === null || !thread || thread.id !== threadId) return
    if (syncedThreadIdRef.current === threadId) return
    syncedThreadIdRef.current = threadId
    setPrefs({
      provider: thread.provider,
      model: thread.model ?? 'default',
      effort: thread.effort ?? 'default',
      fastMode: thread.fastMode ?? false,
    })
  }, [threadId, thread])

  // Clamp sticky provider & model prefs once providers finish loading.
  useEffect(() => {
    if (providers.length === 0) return
    const activeProvider = resolveProvider(prefs.provider, providers)
    const resolved = resolvePrefsForProvider(prefs, activeProvider)
    if (
      resolved.provider !== prefs.provider ||
      resolved.model !== prefs.model ||
      resolved.effort !== prefs.effort ||
      resolved.fastMode !== prefs.fastMode
    ) {
      setPrefs(resolved)
    }
  }, [providers, prefs])

  const selectProvider = useCallback(
    (newProviderId: string) => {
      const nextProvider = providers.find((p) => p.id === newProviderId && p.available) ?? null
      if (!nextProvider) return
      setPrefs((prev) => {
        const resolved = resolvePrefsForProvider(
          {
            provider: nextProvider.id,
            model: 'default',
            effort: prev.effort,
            fastMode: prev.fastMode,
          },
          nextProvider,
        )
        writeModelPrefs(resolved)
        return resolved
      })
    },
    [providers],
  )

  const selectModel = useCallback(
    (newModelId: string) => {
      setPrefs((prev) => {
        const activeProvider = resolveProvider(prev.provider, providers)
        const newModel = activeProvider?.models.find((m) => m.id === newModelId)
        const nextEffort =
          prev.effort !== 'default' && !newModel?.efforts?.includes(prev.effort)
            ? 'default'
            : prev.effort
        const nextFast =
          newModel?.fastMode && !activeProvider?.fastModeUnavailable ? prev.fastMode : false
        const next = {
          provider: activeProvider?.id ?? prev.provider,
          model: newModelId,
          effort: nextEffort,
          fastMode: nextFast,
        }
        writeModelPrefs(next)
        return next
      })
    },
    [providers],
  )

  const selectEffort = useCallback((nextEffort: string) => {
    setPrefs((prev) => {
      const next = { ...prev, effort: nextEffort }
      writeModelPrefs(next)
      return next
    })
  }, [])

  const toggleFastMode = useCallback(() => {
    setPrefs((prev) => {
      const next = { ...prev, fastMode: !prev.fastMode }
      writeModelPrefs(next)
      return next
    })
  }, [])

  const activeProvider = resolveProvider(prefs.provider, providers)

  return {
    providerId: prefs.provider,
    model: prefs.model,
    effort: prefs.effort,
    fastMode: prefs.fastMode,
    activeProvider,
    selectProvider,
    selectModel,
    selectEffort,
    toggleFastMode,
  }
}
