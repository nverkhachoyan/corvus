import type { ChatEvent } from '@corvus/shared/chat'
import type { StudyLogEntryDto } from '@corvus/shared/study-log'
import { describe, expect, it } from 'vitest'
import {
  draftErrors,
  draftFromEntry,
  draftRequest,
  entryPlace,
  filterEntries,
  loggedEntries,
  NO_FILTER,
  newDraft,
  nextStatus,
  withKind,
} from './studyLog.logic.ts'

function entry(over: Partial<StudyLogEntryDto>): StudyLogEntryDto {
  return {
    id: 'a1b2c3d4',
    kind: 'misconception',
    title: 'Thinks read() fills the buffer',
    body: 'Short reads happen on pipes.',
    status: 'open',
    sourceId: 'bk',
    chapter: 'ch05',
    exercise: null,
    refs: ['bk:ch05/01-io.md#L2-4'],
    resolvedAt: null,
    threadId: null,
    history: [],
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...over,
  }
}

describe('loggedEntries', () => {
  it('reads each successful log_study result, keeping a created entry as created', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 'c1', name: 'mcp__corvus__log_study', input: {} },
      {
        type: 'tool_result',
        id: 'c1',
        isError: false,
        output:
          'created a1b2c3d4 misconception: Thinks read() fills the buffer\n' +
          'resolved 0000beef exercise: Ex 5.2\n' +
          "The learner sees these under your answer; don't repeat them.",
      },
      { type: 'tool_call', id: 'c2', name: 'log_study', input: {} },
      { type: 'tool_result', id: 'c2', isError: true, output: 'created deadbeef insight: nope' },
      { type: 'tool_call', id: 'c3', name: 'log_study', input: {} },
      {
        type: 'tool_result',
        id: 'c3',
        isError: false,
        output:
          'updated a1b2c3d4 misconception: Expects full reads\nunchanged 11112222 decision: x',
      },
    ]
    expect(loggedEntries(events)).toEqual([
      { action: 'resolved', id: '0000beef', kind: 'exercise', title: 'Ex 5.2' },
      { action: 'created', id: 'a1b2c3d4', kind: 'misconception', title: 'Expects full reads' },
    ])
  })

  it('ignores other tools', () => {
    expect(
      loggedEntries([
        { type: 'tool_call', id: 'c1', name: 'save_quiz', input: {} },
        { type: 'tool_result', id: 'c1', isError: false, output: 'created a1b2c3d4 insight: x' },
      ]),
    ).toEqual([])
  })
})

describe('statuses and filters', () => {
  it('toggles misconceptions and steps exercises forward', () => {
    expect(nextStatus('open')).toBe('resolved')
    expect(nextStatus('resolved')).toBe('open')
    expect(nextStatus('todo')).toBe('in_progress')
    expect(nextStatus('done')).toBe('todo')
    expect(nextStatus(null)).toBeNull()
  })

  it('filters by kind, status and every search word', () => {
    const entries = [
      entry({}),
      entry({
        id: 'e2',
        kind: 'exercise',
        status: 'done',
        title: 'Ex 5.2: tee',
        body: '',
        exercise: '5.2',
      }),
    ]
    expect(filterEntries(entries, { ...NO_FILTER, kind: 'exercise' }).map((e) => e.id)).toEqual([
      'e2',
    ])
    expect(filterEntries(entries, { ...NO_FILTER, status: 'open' })).toHaveLength(1)
    expect(filterEntries(entries, { ...NO_FILTER, q: 'PIPES short' })).toHaveLength(1)
    expect(filterEntries(entries, { ...NO_FILTER, q: 'bk' })).toHaveLength(2)
    expect(filterEntries(entries, { ...NO_FILTER, q: 'pipes tee' })).toHaveLength(0)
    const accented = [entry({ id: 'e3', title: 'Résumé of signals' })]
    expect(filterEntries(accented, { ...NO_FILTER, q: 'resume' })).toHaveLength(1)
  })

  it('places an entry by source, chapter and exercise', () => {
    expect(entryPlace(entry({ exercise: '5.2' }))).toBe('bk · Ch. 5 · Ex. 5.2')
    expect(entryPlace(entry({ sourceId: null, chapter: 'appendix' }))).toBe('appendix')
  })
})

describe('drafts', () => {
  it('round-trips an entry and validates caps and exercise keys', () => {
    const draft = draftFromEntry(entry({}))
    expect(draftRequest({ ...draft, refs: 'bk:a.md#L1-2, bk:b.md\n' }).refs).toEqual([
      'bk:a.md#L1-2',
      'bk:b.md',
    ])
    expect(draftErrors(draft)).toEqual({})
    expect(draftErrors({ ...draft, title: 'x'.repeat(121) }).title).toMatch(/120/)
    expect(draftErrors(withKind(newDraft(), 'exercise')).exercise).toBeDefined()
  })

  it('switching kind keeps a valid status', () => {
    expect(withKind(newDraft('misconception'), 'exercise').status).toBe('todo')
    expect(withKind(newDraft('exercise'), 'insight').status).toBeNull()
  })
})
