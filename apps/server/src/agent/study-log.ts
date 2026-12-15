import type { DatabaseSync } from 'node:sqlite'
import type { StudyLogEntryDto } from '@corvus/shared/study-log'
import { dateIn, type LearnerZone } from '../learner-time.ts'
import type { StudyLogChange } from '../study-log.ts'
import { listStudyLog, studyLogCounts } from '../study-log.ts'

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function placeOf(entry: StudyLogEntryDto): string {
  return [entry.sourceId, entry.chapter, entry.exercise ? `ex ${entry.exercise}` : null]
    .filter((p): p is string => p !== null)
    .join(' ')
}

function entryHeadline(entry: StudyLogEntryDto): string {
  const place = placeOf(entry)
  return `[${entry.id}] ${entry.kind}${entry.status ? ` · ${entry.status}` : ''}${place ? ` · ${place}` : ''} — ${entry.title}`
}

function resolutionNote(entry: StudyLogEntryDto, zone: LearnerZone): string | null {
  if (entry.status !== 'resolved') return null
  const item = entry.history.findLast((h) => h.status === 'resolved' && h.note)
  return item?.note ? `resolved ${dateIn(new Date(item.at), zone)}: ${oneLine(item.note)}` : null
}

export function studyLogText(
  entries: readonly StudyLogEntryDto[],
  total: number,
  zone: LearnerZone,
): string {
  if (entries.length === 0) return 'No study log entries match.'
  const lines = [
    `${total} ${total === 1 ? 'entry' : 'entries'}${total > entries.length ? `, newest ${entries.length}` : ''}, most recently updated first:`,
  ]
  for (const entry of entries) {
    lines.push(`- ${entryHeadline(entry)}`)
    if (entry.body) lines.push(`  ${oneLine(entry.body)}`)
    if (entry.refs.length > 0) lines.push(`  refs: ${entry.refs.join(', ')}`)
    const resolved = resolutionNote(entry, zone)
    if (resolved) lines.push(`  ${resolved}`)
  }
  return lines.join('\n')
}

function changeLine(change: StudyLogChange): string {
  return `${change.action} ${change.entry.id} ${change.entry.kind}: ${change.entry.title}`
}

const DIGEST_ENTRIES = 8
const READING_ENTRIES = 5

function activeEntries(db: DatabaseSync, notebookId: string): StudyLogEntryDto[] {
  return [
    ...listStudyLog(db, notebookId, { kind: 'misconception', status: 'open' }),
    ...listStudyLog(db, notebookId, { kind: 'exercise', status: 'in_progress' }),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function countsLine(db: DatabaseSync, notebookId: string): string | null {
  const counts = studyLogCounts(db, notebookId)
  if (counts.length === 0) return null
  return counts.map((c) => `${c.kind}${c.status ? ` ${c.status}` : ''} ${c.count}`).join(', ')
}

export function studyLogDigest(
  db: DatabaseSync,
  notebookId: string,
  chapters: readonly string[],
): string | null {
  const counts = countsLine(db, notebookId)
  if (!counts) return null
  const rank = (e: StudyLogEntryDto) => {
    const i = e.chapter ? chapters.indexOf(e.chapter) : -1
    return i === -1 ? chapters.length : i
  }
  const shown = activeEntries(db, notebookId)
    .map((e, order) => ({ e, order }))
    .sort((a, b) => rank(a.e) - rank(b.e) || a.order - b.order)
    .slice(0, DIGEST_ENTRIES)
    .map(({ e }) => `- ${entryHeadline(e)}`)
  return [
    '## Study log',
    `Entries: ${counts}. Update an entry by its [id] with log_study; list_study_log shows the rest.`,
    ...shown,
  ].join('\n')
}

export function chapterStudyLog(
  db: DatabaseSync,
  notebookId: string,
  chapter: string,
): string | null {
  const shown = activeEntries(db, notebookId)
    .filter((e) => e.chapter === chapter)
    .slice(0, READING_ENTRIES)
  if (shown.length === 0) return null
  return ['Study log for this chapter:', ...shown.map((e) => `- ${entryHeadline(e)}`)].join('\n')
}

export function changesText(changes: readonly StudyLogChange[]): string {
  return changes.map(changeLine).join('\n')
}
