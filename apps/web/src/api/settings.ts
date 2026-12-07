import { queryKeys } from '@corvus/client/query-keys'
import type { ModelChoice } from '@corvus/shared/models'
import type { NotebookDto } from '@corvus/shared/notebooks'
import type { SettingsDto } from '@corvus/shared/settings'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import {
  clearLegacyModelPrefs,
  hasLegacyModelPrefs,
  readLegacyModelPrefs,
} from '../lib/legacyModelPrefs.ts'
import { getSettings, listProviders, putSettings, updateNotebook } from './client.ts'

/** The global default model, as stored and as it resolves (M19). */
export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => getSettings(signal),
    refetchOnWindowFocus: true,
  })
}

export function useSetGlobalDefault() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (defaultModel: ModelChoice | null) => putSettings({ defaultModel }),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.settings, settings),
    // Every notebook's resolved default can change with it.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.statuses }),
  })
}

/** Whether answers show the model's reasoning (M25); on until the settings say otherwise. */
export function useShowThinking(): boolean {
  return useSettings().data?.showThinking ?? true
}

export function useSetShowThinking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (showThinking: boolean) => putSettings({ showThinking }),
    onMutate: (showThinking) => {
      queryClient.setQueryData<SettingsDto>(queryKeys.settings, (prev) =>
        prev ? { ...prev, showThinking } : prev,
      )
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.settings, settings),
    onError: () => void queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
  })
}

/** A notebook's own default; null goes back to the global default. */
export function useSetNotebookDefault() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, defaultModel }: { id: string; defaultModel: ModelChoice | null }) =>
      updateNotebook(id, { defaultModel }),
    onSuccess: (updated) => {
      queryClient.setQueryData<NotebookDto[]>(queryKeys.notebooks, (prev) =>
        prev?.map((n) => (n.id === updated.id ? updated : n)),
      )
    },
    onSettled: (_data, _err, { id }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notebooks })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status(id) })
    },
  })
}

/**
 * Once per browser: the composer's last pick from before M19 becomes the global default when
 * none is set, so nobody loses it; the old keys go either way.
 */
export function useMoveLegacyModelPrefs(): void {
  const settings = useSettings().data
  const setGlobal = useSetGlobalDefault()
  const doneRef = useRef(false)
  useEffect(() => {
    if (!settings || doneRef.current) return
    doneRef.current = true
    let storage: Storage
    try {
      storage = window.localStorage
      if (!hasLegacyModelPrefs(storage)) return
    } catch {
      return
    }
    const legacy = readLegacyModelPrefs(storage)
    if (legacy && settings.defaultModel === null) {
      setGlobal.mutate(legacy, { onSuccess: () => clearLegacyModelPrefs(storage) })
    } else {
      clearLegacyModelPrefs(storage)
    }
  }, [settings, setGlobal])
}

/** Installed agents, for pickers outside a notebook (the home page's Default model…). */
export function useProviders() {
  return useQuery({
    queryKey: queryKeys.providers,
    queryFn: ({ signal }) => listProviders(signal),
  })
}
