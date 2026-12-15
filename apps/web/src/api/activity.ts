import { queryKeys } from '@corvus/client/query-keys'
import type { StudyActivityDto } from '@corvus/shared/study-activity'
import { useQuery } from '@tanstack/react-query'
import { useLocalDay } from '../lib/dueRefresh.ts'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson } from './http.ts'

function getStudyActivity(notebookId: string, signal?: AbortSignal): Promise<StudyActivityDto> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const query = zone ? `?tz=${encodeURIComponent(zone)}` : ''
  return requestJson<StudyActivityDto>(inNotebook(notebookId, `/activity${query}`), { signal })
}

/** The notebook's study over the last weeks, on this device's days. */
export function useStudyActivity() {
  const notebookId = useNotebookId()
  const day = useLocalDay()
  return useQuery({
    queryKey: queryKeys.activity(notebookId, day),
    queryFn: ({ signal }) => getStudyActivity(notebookId, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}
