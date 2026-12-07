import { describe, expect, it } from 'vitest'
import { saveGenerated } from './artifacts/save.ts'
import { addAttempt } from './artifacts/store.ts'
import { removeSource } from './registry.ts'
import { studyLogWorkspace } from './study-log.fixtures.ts'
import {
  chapterFromRef,
  listStudyLog,
  MAX_HISTORY,
  normalizeChapter,
  normalizeExercise,
  similarTitles,
  undoStudyLogEntry,
  writeStudyLog,
} from './study-log.ts'

async function created(
  setup: Awaited<ReturnType<typeof studyLogWorkspace>>,
  input: Parameters<typeof writeStudyLog>[2][number],
) {
  const result = await writeStudyLog(setup.db, 'default', [input], setup.opts)
  if (!result.ok) throw new Error(result.errors.join('\n'))
  const [change] = result.changes
  if (!change) throw new Error('nothing written')
  return change.entry
}

describe('normalization', () => {
  it('normalizes numeric chapters to chNN', () => {
    for (const raw of ['5', '05', 'chapter 5', 'ch5', 'Ch. 05', 'ch05']) {
      expect(normalizeChapter(raw)).toBe('ch05')
    }
    expect(normalizeChapter('Appendix A')).toBe('appendix a')
    expect(normalizeChapter('  ')).toBeNull()
  })

  it('reads chapters from book and repo paths', () => {
    expect(chapterFromRef('bk:ch05/01-io.md#L1-3')).toBe('ch05')
    expect(chapterFromRef('repo:exercises/chapter06/copy.c')).toBe('ch06')
    expect(chapterFromRef('repo:checkpoint.md')).toBeNull()
  })

  it('normalizes exercise keys', () => {
    expect(normalizeExercise('Ex 5.2')).toBe('5.2')
    expect(normalizeExercise('exercise 05-02')).toBe('5.2')
    expect(normalizeExercise('5.2a')).toBe('5.2a')
    expect(normalizeExercise('')).toBeNull()
  })

  it('compares titles by shared words', () => {
    expect(
      similarTitles('Confuses st_ino with the file descriptor', 'st_ino vs file descriptor'),
    ).toBe(true)
    expect(similarTitles('Off-by-one in read loop', 'Signal mask inheritance')).toBe(false)
  })
})

describe('writeStudyLog', () => {
  it('creates entries with derived source and chapter and a creation record', async () => {
    const setup = await studyLogWorkspace()
    const entry = await created(setup, {
      kind: 'misconception',
      title: 'Thinks read() always fills the buffer',
      body: 'Short reads happen on pipes.',
      refs: ['bk:ch05/01-io.md#L2-L4'],
    })
    expect(entry).toMatchObject({
      status: 'open',
      sourceId: 'bk',
      chapter: 'ch05',
      refs: ['bk:ch05/01-io.md#L2-4'],
      resolvedAt: null,
    })
    expect(entry.id).toMatch(/^[0-9a-f]{8}$/)
    expect(entry.history).toHaveLength(1)
    expect(entry.history[0]?.prev).toBeUndefined()
  })

  it('patches only the given fields, resolves and reopens', async () => {
    const setup = await studyLogWorkspace()
    const entry = await created(setup, {
      kind: 'misconception',
      title: 'Thinks read() always fills the buffer',
      refs: ['bk:ch05/01-io.md#L2-4'],
    })
    const resolved = await writeStudyLog(
      setup.db,
      'default',
      [{ id: entry.id, status: 'resolved', note: 'Saw a pipe return 3 bytes' }],
      setup.opts,
    )
    expect(resolved.ok && resolved.changes[0]?.action).toBe('resolved')
    const [after] = listStudyLog(setup.db, 'default', { ids: [entry.id] })
    expect(after?.title).toBe(entry.title)
    expect(after?.refs).toEqual(entry.refs)
    expect(after?.resolvedAt).not.toBeNull()
    expect(after?.history.at(-1)).toMatchObject({
      status: 'resolved',
      note: 'Saw a pipe return 3 bytes',
      prev: { status: 'open', resolvedAt: null },
    })

    const reopened = await writeStudyLog(
      setup.db,
      'default',
      [{ id: entry.id, status: 'open' }],
      setup.opts,
    )
    expect(reopened.ok && reopened.changes[0]?.action).toBe('reopened')
    expect(listStudyLog(setup.db, 'default', { ids: [entry.id] })[0]?.resolvedAt).toBeNull()
  })

  it('rejects the whole batch when one entry is invalid', async () => {
    const setup = await studyLogWorkspace()
    const result = await writeStudyLog(
      setup.db,
      'default',
      [
        { kind: 'decision', title: 'Use POSIX open/read in Ch. 5' },
        { kind: 'insight', title: 'x'.repeat(121), refs: ['bk:ch05/01-io.md#L1-2'] },
        { kind: 'misconception', title: 'Bad ref', refs: ['bk:ch05/01-io.md#L1-99'] },
        { kind: 'insight', title: 'Long body', body: 'y'.repeat(801), refs: ['bk:ch05/01-io.md'] },
        { kind: 'exercise', title: 'No key' },
        { kind: 'insight', title: 'Has status', status: 'open', refs: ['bk:ch05/01-io.md'] },
        { kind: 'misconception', title: 'No refs at all' },
      ],
      setup.opts,
    )
    expect(result.ok).toBe(false)
    const errors = result.ok ? [] : result.errors.join('\n')
    expect(errors).toContain('entries[1]: title is 121 characters; the limit is 120')
    expect(errors).toContain('line range ends past the end of the file')
    expect(errors).toContain('entries[3]: body is 801 characters; the limit is 800')
    expect(errors).toContain('entries[4]: an exercise needs its exercise key')
    expect(errors).toContain('entries[5]: a insight has no status')
    expect(errors).toContain('entries[6]: a misconception needs at least one ref')
    expect(listStudyLog(setup.db, 'default')).toEqual([])
  })

  it('allows exercises and decisions without refs', async () => {
    const setup = await studyLogWorkspace()
    const result = await writeStudyLog(
      setup.db,
      'default',
      [
        {
          kind: 'exercise',
          title: 'Ex 5.2: tee',
          exercise: '5.2',
          status: 'skipped',
          body: 'Covered by 5.1',
        },
        { kind: 'decision', title: 'Defer Ch. 8 until after Ch. 6', refs: [] },
      ],
      setup.opts,
    )
    expect(result.ok).toBe(true)
    expect(listStudyLog(setup.db, 'default', { kind: 'exercise' })[0]).toMatchObject({
      exercise: '5.2',
      chapter: 'ch05',
      status: 'skipped',
    })
  })

  it('refuses duplicate exercises by key and similar titles within a kind', async () => {
    const setup = await studyLogWorkspace()
    const exercise = await created(setup, {
      kind: 'exercise',
      title: 'Ex 5.1: off-by-one',
      exercise: '5.1',
    })
    const misconception = await created(setup, {
      kind: 'misconception',
      title: 'Confuses st_ino with the file descriptor',
      refs: ['bk:ch05/01-io.md#L1-2'],
    })

    const distinct = await writeStudyLog(
      setup.db,
      'default',
      [{ kind: 'exercise', title: 'Ex 5.2: off-by-one', exercise: '5.2' }],
      setup.opts,
    )
    expect(distinct.ok).toBe(true)

    const refused = await writeStudyLog(
      setup.db,
      'default',
      [
        { kind: 'exercise', title: 'Exercise 5.1 again', exercise: 'ex 05.01' },
        { kind: 'misconception', title: 'st_ino vs file descriptor', refs: ['bk:ch05/01-io.md'] },
        { kind: 'insight', title: 'st_ino vs file descriptor', refs: ['bk:ch05/01-io.md'] },
      ],
      setup.opts,
    )
    expect(refused.ok).toBe(false)
    const errors = refused.ok ? '' : refused.errors.join('\n')
    expect(errors).toContain(
      `entries[0]: looks like existing entry ${exercise.id} (exercise, todo)`,
    )
    expect(errors).toContain(`entries[1]: looks like existing entry ${misconception.id}`)
    expect(errors).not.toContain('entries[2]')

    const allowed = await writeStudyLog(
      setup.db,
      'default',
      [
        {
          kind: 'misconception',
          title: 'st_ino vs file descriptor',
          refs: ['bk:ch05/01-io.md'],
          allowDuplicate: true,
        },
      ],
      setup.opts,
    )
    expect(allowed.ok).toBe(true)
  })

  it('records the thread and keeps the last 15 history items', async () => {
    const setup = await studyLogWorkspace()
    setup.db
      .prepare("INSERT INTO threads (id, created_at, notebook_id) VALUES ('t1', 't0', 'default')")
      .run()
    const entry = await created(setup, { kind: 'decision', title: 'Use POSIX I/O' })
    for (let i = 0; i < MAX_HISTORY + 3; i++) {
      await writeStudyLog(setup.db, 'default', [{ id: entry.id, body: `revision ${i}` }], {
        ...setup.opts,
        threadId: 't1',
      })
    }
    const [after] = listStudyLog(setup.db, 'default')
    expect(after?.threadId).toBe('t1')
    expect(after?.history).toHaveLength(MAX_HISTORY)
    expect(after?.history.at(-1)).toMatchObject({ threadId: 't1', prev: { body: 'revision 16' } })
  })
})

describe('listStudyLog', () => {
  it('filters by source through refs, chapter, status and every query token', async () => {
    const setup = await studyLogWorkspace()
    const both = await created(setup, {
      kind: 'insight',
      title: 'Buffered copy is faster with 4 KiB blocks',
      refs: ['bk:ch05/01-io.md#L1-2', 'repo:exercises/chapter06/copy.c#L3-5'],
    })
    await created(setup, {
      kind: 'exercise',
      title: 'Ex 6.1: copy',
      exercise: '6.1',
      status: 'in_progress',
    })

    expect(listStudyLog(setup.db, 'default', { source: 'repo' }).map((e) => e.id)).toEqual([
      both.id,
    ])
    expect(listStudyLog(setup.db, 'default', { chapter: '6' })).toHaveLength(1)
    expect(listStudyLog(setup.db, 'default', { status: 'in_progress' })).toHaveLength(1)
    expect(listStudyLog(setup.db, 'default', { q: 'BUFFERED blocks' })).toHaveLength(1)
    expect(listStudyLog(setup.db, 'default', { q: 'buffered signals' })).toHaveLength(0)
  })

  it('lists resolved misconceptions due for a re-check after 7 days', async () => {
    const setup = await studyLogWorkspace()
    const entry = await created(setup, {
      kind: 'misconception',
      title: 'Thinks fork copies threads',
      refs: ['bk:ch05/01-io.md'],
    })
    await writeStudyLog(setup.db, 'default', [{ id: entry.id, status: 'resolved' }], setup.opts)
    const soon = new Date('2026-11-05T00:00:00Z')
    const later = new Date('2026-11-09T00:00:00Z')
    expect(listStudyLog(setup.db, 'default', { dueRecheck: true }, soon)).toHaveLength(0)
    expect(listStudyLog(setup.db, 'default', { dueRecheck: true }, later)).toHaveLength(1)
  })

  it('stops a re-check once a tagged item is answered right after the entry was resolved', async () => {
    const setup = await studyLogWorkspace()
    const ids: string[] = []
    for (const title of ['Thinks fork copies threads', 'Thinks exec keeps signal handlers']) {
      const entry = await created(setup, {
        kind: 'misconception',
        title,
        refs: ['bk:ch05/01-io.md'],
      })
      await writeStudyLog(setup.db, 'default', [{ id: entry.id, status: 'resolved' }], setup.opts)
      ids.push(entry.id)
    }
    const [fork, exec] = ids
    const origin = { notebookId: 'default', threadId: null, model: null }
    const quiz = await saveGenerated(
      setup.db,
      setup.opts.loadSource,
      {
        kind: 'quiz',
        title: 'fork',
        scope: {},
        payload: {
          questions: [
            {
              prompt: 'Does fork copy threads?',
              choices: ['Yes', 'No'],
              answer: 1,
              explanation: 'Only the caller.',
              citations: ['bk:ch05/01-io.md#L1'],
              studyLogIds: [fork ?? ''],
            },
          ],
        },
      },
      origin,
    )
    const cards = await saveGenerated(
      setup.db,
      setup.opts.loadSource,
      {
        kind: 'flashcards',
        title: 'exec',
        scope: {},
        payload: {
          cards: [
            {
              front: 'exec and handlers?',
              back: 'Reset to default.',
              citations: ['bk:ch05/01-io.md#L2'],
              studyLogIds: [exec ?? ''],
            },
          ],
        },
      },
      origin,
    )
    if (!quiz.ok || !cards.ok) throw new Error('save failed')
    const due = () =>
      listStudyLog(setup.db, 'default', { dueRecheck: true }, new Date('2099-01-01T00:00:00Z'))
        .map((e) => e.id)
        .sort()

    addAttempt(setup.db, quiz.id, [0])
    addAttempt(setup.db, cards.id, [0])
    expect(due()).toEqual([fork, exec].sort())
    addAttempt(setup.db, quiz.id, [1])
    expect(due()).toEqual([exec])
    addAttempt(setup.db, cards.id, [1])
    expect(due()).toEqual([])
  })

  it('keeps entries when their source is removed', async () => {
    const setup = await studyLogWorkspace()
    await created(setup, { kind: 'decision', title: 'Skip the book chapter', sourceId: 'bk' })
    removeSource(setup.db, 'bk')
    expect(listStudyLog(setup.db, 'default')[0]?.sourceId).toBeNull()
  })
})

describe('undoStudyLogEntry', () => {
  it('reverts an update from prev, then deletes the created entry', async () => {
    const setup = await studyLogWorkspace()
    const entry = await created(setup, {
      kind: 'misconception',
      title: 'Thinks read() always fills the buffer',
      refs: ['bk:ch05/01-io.md#L2-4'],
    })
    await writeStudyLog(
      setup.db,
      'default',
      [{ id: entry.id, status: 'resolved', title: 'Expects full reads' }],
      setup.opts,
    )
    const reverted = undoStudyLogEntry(setup.db, entry.id)
    expect(reverted?.entry).toMatchObject({
      title: entry.title,
      status: 'open',
      resolvedAt: null,
    })
    expect(reverted?.entry?.history).toHaveLength(1)
    expect(undoStudyLogEntry(setup.db, entry.id)).toEqual({ entry: null })
    expect(undoStudyLogEntry(setup.db, entry.id)).toBeNull()
  })
})
