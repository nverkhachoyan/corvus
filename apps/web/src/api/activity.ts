import { queryKeys } from '@corvus/client/query-keys'
import type { ActivityDayDetailDto, StudyActivityDto } from '@corvus/shared/study-activity'
import { useQuery } from '@tanstack/react-query'
import { useLocalDay } from '../lib/dueRefresh.ts'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson } from './http.ts'

function zoneQuery(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return zone ? `?tz=${encodeURIComponent(zone)}` : ''
}

function getStudyActivity(notebookId: string, signal?: AbortSignal): Promise<StudyActivityDto> {
  return requestJson<StudyActivityDto>(inNotebook(notebookId, `/activity${zoneQuery()}`), {
    signal,
  })
}

function getActivityDay(
  notebookId: string,
  date: string,
  signal?: AbortSignal,
): Promise<ActivityDayDetailDto> {
  return requestJson<ActivityDayDetailDto>(
    inNotebook(notebookId, `/activity/${encodeURIComponent(date)}${zoneQuery()}`),
    { signal },
  )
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

/** What was studied on one of this device's days, while a day is open on the Activity grid. */
export function useActivityDay(date: string | null) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.activityDay(notebookId, date ?? ''),
    queryFn: ({ signal }) => getActivityDay(notebookId, date ?? '', signal),
    enabled: notebookId !== '' && date !== null,
    staleTime: 30_000,
  })
}
