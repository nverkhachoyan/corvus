export const STUDY_LOG_KINDS = ['misconception', 'insight', 'exercise', 'decision'] as const
export type StudyLogKind = (typeof STUDY_LOG_KINDS)[number]

export const MISCONCEPTION_STATUSES = ['open', 'resolved'] as const
export const EXERCISE_STATUSES = ['todo', 'in_progress', 'done', 'skipped'] as const
export type StudyLogStatus =
  | (typeof MISCONCEPTION_STATUSES)[number]
  | (typeof EXERCISE_STATUSES)[number]

export type StudyLogSnapshot = {
  title: string
  body: string
  status: StudyLogStatus | null
  sourceId: string | null
  chapter: string | null
  exercise: string | null
  refs: string[]
  resolvedAt: string | null
}

export type StudyLogHistoryItem = {
  at: string
  status: StudyLogStatus | null
  note?: string
  threadId?: string | null
  prev?: StudyLogSnapshot
}

export type StudyLogEntryDto = StudyLogSnapshot & {
  id: string
  kind: StudyLogKind
  threadId: string | null
  history: StudyLogHistoryItem[]
  createdAt: string
  updatedAt: string
}

export type StudyLogQuery = {
  source?: string
  chapter?: string
  kind?: StudyLogKind
  status?: StudyLogStatus
  q?: string
  dueRecheck?: boolean
}

export type CreateStudyLogRequest = {
  kind: StudyLogKind
  title: string
  body?: string
  status?: StudyLogStatus | null
  sourceId?: string | null
  chapter?: string | null
  exercise?: string | null
  refs?: string[]
}

export type UpdateStudyLogRequest = Partial<Omit<CreateStudyLogRequest, 'kind'>> & {
  note?: string
}

export type UndoStudyLogResponse = { entry: StudyLogEntryDto | null }
