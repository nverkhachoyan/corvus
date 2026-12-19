import type { ChatEvent } from '@corvus/shared/chat'
import {
  EXERCISE_STATUSES,
  MISCONCEPTION_STATUSES,
  STUDY_LOG_KINDS,
  type StudyLogEntryDto,
  type StudyLogKind,
  type StudyLogStatus,
} from '@corvus/shared/study-log'
import { foldText } from '../../lib/textMatch.ts'

export const MAX_TITLE = 120
export const MAX_BODY = 800

export const KIND_LABEL: Record<StudyLogKind, string> = {
  misconception: 'Misconception',
  insight: 'Insight',
  exercise: 'Exercise',
  decision: 'Decision',
}

export const STATUS_LABEL: Record<StudyLogStatus, string> = {
  open: 'Open',
  resolved: 'Resolved',
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  skipped: 'Skipped',
}

export function statusesFor(kind: StudyLogKind): readonly StudyLogStatus[] {
  if (kind === 'misconception') return MISCONCEPTION_STATUSES
  if (kind === 'exercise') return EXERCISE_STATUSES
  return []
}

const NEXT_STATUS: Partial<Record<StudyLogStatus, StudyLogStatus>> = {
  open: 'resolved',
  resolved: 'open',
  todo: 'in_progress',
  in_progress: 'done',
  done: 'todo',
  skipped: 'todo',
}

export function nextStatus(status: StudyLogStatus | null): StudyLogStatus | null {
  return status ? (NEXT_STATUS[status] ?? null) : null
}

export type LogAction = 'created' | 'updated' | 'resolved' | 'reopened'
export type LoggedEntry = { action: LogAction; id: string; kind: StudyLogKind; title: string }

const CHANGE_RE =
  /^(created|updated|resolved|reopened) ([0-9a-f]{8}) (misconception|insight|exercise|decision): (.+)$/gm

function isKind(value: string): value is StudyLogKind {
  return STUDY_LOG_KINDS.some((k) => k === value)
}

function isAction(value: string): value is LogAction {
  return value === 'created' || value === 'updated' || value === 'resolved' || value === 'reopened'
}

/** The entries a turn's successful log_study calls wrote, latest change per entry. */
export function loggedEntries(events: readonly ChatEvent[]): LoggedEntry[] {
  const calls = new Set<string>()
  const byId = new Map<string, LoggedEntry>()
  for (const event of events) {
    if (event.type === 'tool_call' && event.name.replace(/^mcp__corvus__/, '') === 'log_study') {
      calls.add(event.id)
    } else if (event.type === 'tool_result' && !event.isError && calls.has(event.id)) {
      for (const [, action = '', id = '', kind = '', title = ''] of event.output.matchAll(
        CHANGE_RE,
      )) {
        if (!isAction(action) || !isKind(kind)) continue
        const earlier = byId.get(id)
        byId.delete(id)
        byId.set(id, {
          action: earlier?.action === 'created' ? 'created' : action,
          id,
          kind,
          title,
        })
      }
    }
  }
  return [...byId.values()]
}

export const ACTION_LABEL: Record<LogAction, string> = {
  created: 'Logged',
  updated: 'Updated',
  resolved: 'Resolved',
  reopened: 'Reopened',
}

export type StudyLogFilter = {
  kind: StudyLogKind | null
  status: StudyLogStatus | null
  q: string
}

export const NO_FILTER: StudyLogFilter = { kind: null, status: null, q: '' }

export function filterEntries(
  entries: readonly StudyLogEntryDto[],
  filter: StudyLogFilter,
): StudyLogEntryDto[] {
  const tokens = foldText(filter.q).split(/\s+/).filter(Boolean)
  return entries.filter((e) => {
    if (filter.kind && e.kind !== filter.kind) return false
    if (filter.status && e.status !== filter.status) return false
    if (tokens.length === 0) return true
    const haystack = foldText(
      [e.title, e.body, e.sourceId ?? '', e.chapter ?? '', e.exercise ?? '', ...e.refs].join(' '),
    )
    return tokens.every((t) => haystack.includes(t))
  })
}

export function kindCounts(entries: readonly StudyLogEntryDto[]): Record<StudyLogKind, number> {
  const counts: Record<StudyLogKind, number> = {
    misconception: 0,
    insight: 0,
    exercise: 0,
    decision: 0,
  }
  for (const e of entries) counts[e.kind] += 1
  return counts
}

export function entryPlace(entry: StudyLogEntryDto): string {
  const chapter = entry.chapter ? (/^ch(\d+)$/.exec(entry.chapter)?.[1] ?? null) : null
  return [
    entry.sourceId,
    chapter ? `Ch. ${Number(chapter)}` : entry.chapter,
    entry.exercise ? `Ex. ${entry.exercise}` : null,
  ]
    .filter((p): p is string => p !== null)
    .join(' · ')
}

export type EntryDraft = {
  kind: StudyLogKind
  title: string
  body: string
  status: StudyLogStatus | null
  chapter: string
  exercise: string
  refs: string
}

export function newDraft(kind: StudyLogKind = 'misconception'): EntryDraft {
  return {
    kind,
    title: '',
    body: '',
    status: statusesFor(kind)[0] ?? null,
    chapter: '',
    exercise: '',
    refs: '',
  }
}

export function draftFromEntry(entry: StudyLogEntryDto): EntryDraft {
  return {
    kind: entry.kind,
    title: entry.title,
    body: entry.body,
    status: entry.status,
    chapter: entry.chapter ?? '',
    exercise: entry.exercise ?? '',
    refs: entry.refs.join('\n'),
  }
}

export function withKind(draft: EntryDraft, kind: StudyLogKind): EntryDraft {
  const allowed = statusesFor(kind)
  const status =
    draft.status && allowed.includes(draft.status) ? draft.status : (allowed[0] ?? null)
  return { ...draft, kind, status, exercise: kind === 'exercise' ? draft.exercise : '' }
}

export function draftErrors(
  draft: EntryDraft,
): Partial<Record<'title' | 'body' | 'exercise', string>> {
  const errors: Partial<Record<'title' | 'body' | 'exercise', string>> = {}
  const title = draft.title.trim()
  if (!title) errors.title = 'Give it a title.'
  else if (title.length > MAX_TITLE) errors.title = `Keep the title under ${MAX_TITLE} characters.`
  if (draft.body.trim().length > MAX_BODY) errors.body = `Keep it under ${MAX_BODY} characters.`
  if (draft.kind === 'exercise' && !draft.exercise.trim()) {
    errors.exercise = 'Which exercise, e.g. 5.2?'
  }
  return errors
}

export function draftRequest(draft: EntryDraft) {
  return {
    title: draft.title.trim(),
    body: draft.body.trim(),
    status: draft.status,
    chapter: draft.chapter.trim() || null,
    exercise: draft.kind === 'exercise' ? draft.exercise.trim() || null : null,
    refs: draft.refs
      .split(/[\n,]+/)
      .map((r) => r.trim())
      .filter(Boolean),
  }
}
