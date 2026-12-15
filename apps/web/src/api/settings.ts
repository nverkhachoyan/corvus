import { queryKeys } from '@corvus/client/query-keys'
import type { BuildDto } from '@corvus/shared/build'
import type { ModelChoice } from '@corvus/shared/models'
import type { NotebookDto } from '@corvus/shared/notebooks'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SettingsDto, UpdateSettingsRequest } from '@corvus/shared/settings'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import {
  clearLegacyModelPrefs,
  hasLegacyModelPrefs,
  readLegacyModelPrefs,
} from '../lib/legacyModelPrefs.ts'
import { requestJson } from './http.ts'
import { updateNotebook } from './notebooks.ts'

function getSettings(signal?: AbortSignal): Promise<SettingsDto> {
  return requestJson<SettingsDto>('/api/settings', { signal })
}

function putSettings(body: UpdateSettingsRequest): Promise<SettingsDto> {
  return requestJson<SettingsDto>('/api/settings', { method: 'PUT', body: JSON.stringify(body) })
}

function listProviders(signal?: AbortSignal): Promise<ProviderDto[]> {
  return requestJson<ProviderDto[]>('/api/providers', { signal })
}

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

export function useSetBackgroundModel() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (backgroundModel: ModelChoice | null) => putSettings({ backgroundModel }),
    onMutate: (backgroundModel) => {
      queryClient.setQueryData<SettingsDto>(queryKeys.settings, (prev) =>
        prev ? { ...prev, backgroundModel } : prev,
      )
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.settings, settings),
    onError: () => void queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
  })
}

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

// One-time browser migration: promotes legacy localStorage model pick to global default if unset.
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

export function useProviders() {
  return useQuery({
    queryKey: queryKeys.providers,
    queryFn: ({ signal }) => listProviders(signal),
  })
}

function getBuild(signal?: AbortSignal): Promise<BuildDto> {
  return requestJson<BuildDto>('/api/build', { signal })
}

/** What the server process runs; it changes only when the server restarts. */
export function useBuild() {
  return useQuery({
    queryKey: queryKeys.build,
    queryFn: ({ signal }) => getBuild(signal),
    staleTime: 60_000,
  })
}
