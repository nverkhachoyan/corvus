import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDigest } from '../agent/digest.ts'
import { bookToc } from '../agent/study.ts'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { createThread, deleteThread } from '../chat/threads.ts'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, deleteSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { buildBook } from './build.ts'
import {
  bookRecalls,
  dueRecalls,
  notebookDueRecalls,
  recallIntervalDays,
  recordRecall,
} from './recalls.ts'

const CHAPTER = [
  '# Chapter 6: Files',
  '',
  'Intro.',
  '',
  '## Disks',
  '',
  'A platter has two surfaces.',
  '',
  '## Structure',
  '',
  'Block groups.',
  '',
].join('\n')

const DISKS = 'ch06/01-disks.md'
const DAY = 24 * 60 * 60 * 1000

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-recalls-')
  const booksDir = join(dir, 'books')
  const built = buildBook({
    chapter: '06',
    transcription: {
      chapterFile: '06-files.md',
      text: CHAPTER,
      bytes: Buffer.from(CHAPTER),
      figures: [],
    },
    title: 'Book',
    author: 'Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(booksDir, 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  return { db, booksDir }
}

function at(iso: string) {
  return () => new Date(iso)
}

function recall(
  db: ReturnType<typeof openMemoryDb>,
  outcome: 'solid' | 'partial' | 'shaky',
  when: string,
  extra: { peeked?: boolean; gaps?: string; file?: string } = {},
) {
  return recordRecall(
    db,
    {
      notebookId: 'default',
      bookId: 'bk',
      chapter: 'ch06',
      file: extra.file ?? DISKS,
      outcome,
      peeked: extra.peeked ?? false,
      gaps: extra.gaps ?? '',
      threadId: null,
    },
    at(when),
  )
}

function recordTool() {
  const found = corvusTools.find((t) => t.name === 'record_recall')
  if (!found) throw new Error('Missing tool: record_recall')
  return found
}

describe('recallIntervalDays', () => {
  type Outcome = 'solid' | 'partial' | 'shaky'
  const T0 = Date.parse('2026-12-01T10:00:00.000Z')
  // Each attempt is [outcome, days after the first]; a peeked solid is 'peeked'.
  function days(...attempts: [Outcome | 'peeked', number][]): number {
    return recallIntervalDays(
      attempts.map(([outcome, day]) => ({
        outcome: outcome === 'peeked' ? 'solid' : outcome,
        peeked: outcome === 'peeked',
        at: T0 + day * DAY,
      })),
    )
  }

  it('brings shaky back tomorrow, partial in three days and doubles solid streaks', () => {
    expect(recallIntervalDays([])).toBe(0)
    expect(days(['shaky', 0])).toBe(1)
    expect(days(['partial', 0])).toBe(3)
    expect(days(['solid', 0])).toBe(7)
    expect(days(['solid', 0], ['solid', 7])).toBe(14)
    expect(days(['solid', 0], ['solid', 7], ['solid', 21])).toBe(28)
    const onTime = [0, 7, 21, 49, 105, 165, 225, 285].map((d): [Outcome, number] => ['solid', d])
    expect(days(...onTime)).toBe(60)
    expect(days(['solid', 0], ['shaky', 7], ['solid', 8])).toBe(7)
  })

  it('schedules a solid recall written while looking back like a partial one', () => {
    expect(days(['peeked', 0])).toBe(3)
    expect(days(['solid', 0], ['peeked', 7], ['solid', 10])).toBe(7)
  })

  it('does not grow the interval for a solid recall made before the section was due', () => {
    expect(days(['solid', 0], ['solid', 0.01])).toBe(7)
    expect(days(['solid', 0], ['solid', 0.01], ['solid', 0.02], ['solid', 0.03])).toBe(7)
    expect(days(['solid', 0], ['solid', 3])).toBe(10)
    expect(days(['solid', 0], ['solid', 0.01], ['solid', 7])).toBe(14)
    expect(days(['solid', 0], ['solid', 30])).toBe(14)
  })

  it('still drops the interval for a weaker recall made early', () => {
    expect(days(['solid', 0], ['solid', 7], ['partial', 8])).toBe(3)
    expect(days(['solid', 0], ['shaky', 0.01])).toBe(1)
  })
})

describe('section recalls store', () => {
  it('keeps each section newest attempt with its count and due date', async () => {
    const { db } = await setup()
    recall(db, 'shaky', '2026-12-01T10:00:00.000Z', { gaps: 'Forgot sectors.' })
    const saved = recall(db, 'solid', '2026-12-02T10:00:00.000Z')
    expect(saved).toEqual({
      chapter: 'ch06',
      file: DISKS,
      outcome: 'solid',
      peeked: false,
      gaps: '',
      recalledAt: '2026-12-02T10:00:00.000Z',
      attempts: 2,
      dueAt: '2026-12-09T10:00:00.000Z',
    })
    recall(db, 'partial', '2026-12-03T10:00:00.000Z', {
      file: 'ch06/02-structure.md',
      gaps: 'x'.repeat(400),
    })
    const all = bookRecalls(db, 'bk')
    expect(all.map((r) => r.file)).toEqual(['ch06/02-structure.md', DISKS])
    expect(all[0]?.gaps).toHaveLength(300)

    const now = new Date('2026-12-07T00:00:00.000Z')
    expect(dueRecalls(all, now).map((r) => r.file)).toEqual(['ch06/02-structure.md'])
    expect(dueRecalls(all, new Date(now.getTime() + 10 * DAY)).map((r) => r.file)).toEqual([
      'ch06/02-structure.md',
      DISKS,
    ])
  })

  it('goes away with the book and outlives the chat it came from', async () => {
    const { db, booksDir } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    await recordTool().run(createToolContext(db, 'default', { threadId: thread.id, model: null }), {
      section: `bk:${DISKS}`,
      outcome: 'partial',
      peeked: false,
    })
    deleteThread(db, thread.id)
    expect(bookRecalls(db, 'bk')).toHaveLength(1)
    await deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    expect(db.prepare('SELECT count(*) AS n FROM section_recalls').get()).toEqual({ n: 0 })
  })
})

describe('record_recall', () => {
  it('keeps a seven-day interval when a section is recalled well again the same day', async () => {
    const { db } = await setup()
    const ctx = createToolContext(db, 'default')
    const replies: string[] = []
    for (let i = 0; i < 4; i++) {
      replies.push(
        await recordTool().run(ctx, { section: `bk:${DISKS}`, outcome: 'solid', peeked: false }),
      )
    }
    for (const reply of replies) expect(reply).toContain('brings it back for recall in 7 days, on')
    const [saved] = bookRecalls(db, 'bk')
    expect(saved?.attempts).toBe(4)
    expect(Date.parse(saved?.dueAt ?? '') - Date.parse(saved?.recalledAt ?? '')).toBe(7 * DAY)
  })

  it('records a verdict on a section from a block ref inside it', async () => {
    const { db } = await setup()
    const ctx = createToolContext(db, 'default')
    const result = await recordTool().run(ctx, {
      section: `bk:${DISKS}#L3-4`,
      outcome: 'partial',
      peeked: true,
      gaps: ' Left out that a platter has two surfaces. ',
    })
    expect(result).toMatch(
      /^Recorded a partial recall of "Disks" \(bk:ch06\/01-disks\.md\), attempt 1\. The Reader brings it back for recall in 3 days, on \d{4}-\d{2}-\d{2}\.$/,
    )
    expect(bookRecalls(db, 'bk')).toMatchObject([
      { chapter: 'ch06', peeked: true, gaps: 'Left out that a platter has two surfaces.' },
    ])
  })

  it('refuses anything that is not a section of a book in this notebook', async () => {
    const { db } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    const run = (section: string, notebookId = 'default') =>
      recordTool().run(createToolContext(db, notebookId), {
        section,
        outcome: 'solid',
        peeked: false,
      })
    await expect(run('nope')).rejects.toThrow('Not recorded: "nope" is not a ref')
    await expect(run('other:ch06/01-disks.md')).rejects.toThrow(
      'Not recorded: there is no book "other"',
    )
    await expect(run(`bk:${DISKS}`, other.id)).rejects.toThrow('there is no book "bk"')
    await expect(run('bk:book.yaml')).rejects.toThrow('is not a section of "Book"')
    expect(bookRecalls(db, 'bk')).toEqual([])
  })

  describe("dates on the learner's clock", () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    // 7 PM on Dec 14 in California is 03:00 on Dec 15 in UTC.
    const LA_EVENING = new Date('2026-12-15T03:00:00.000Z')

    it('names the day the recall comes back in the learner zone', async () => {
      const { db } = await setup()
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(LA_EVENING)
      const origin = { threadId: null, model: null, timeZone: 'America/Los_Angeles' }
      const reply = await recordTool().run(createToolContext(db, 'default', origin), {
        section: `bk:${DISKS}`,
        outcome: 'shaky',
        peeked: false,
      })
      expect(reply).toContain('brings it back for recall in 1 day, on 2026-12-15.')
    })

    it('dates book_toc recalls in the learner zone', async () => {
      const { db } = await setup()
      recall(db, 'shaky', LA_EVENING.toISOString())
      const source = await loadSource(db, 'bk')
      expect(await bookToc(db, 'default', source, 'ch06', 'America/Los_Angeles')).toContain(
        'recalled 2026-12-14: shaky, due again 2026-12-15',
      )
      expect(await bookToc(db, 'default', source, 'ch06', 'UTC')).toContain(
        'recalled 2026-12-15: shaky, due again 2026-12-16',
      )
    })
  })
})

describe('recalls for the agent and the web', () => {
  it('shows recalls in book_toc and due sections in the digest', async () => {
    const { db } = await setup()
    recall(db, 'shaky', '2026-12-01T10:00:00.000Z')
    const source = await loadSource(db, 'bk')
    expect(await bookToc(db, 'default', source, 'ch06', 'UTC')).toContain(
      `bk:${DISKS} — Disks · recalled 2026-12-01: shaky, due again 2026-12-02`,
    )
    const later = await buildDigest(db, 'default', (id) => loadSource(db, id), {
      now: new Date('2026-12-05T00:00:00.000Z'),
    })
    expect(later.text).toContain(`Due for recall again: "Disks" (bk:${DISKS}, last shaky).`)
    const sooner = await buildDigest(db, 'default', (id) => loadSource(db, id), {
      now: new Date('2026-12-01T12:00:00.000Z'),
    })
    expect(sooner.text).not.toContain('Due for recall')
  })

  it('serves a book recalls to its own notebook only', async () => {
    const { db } = await setup()
    recall(db, 'partial', '2026-12-01T10:00:00.000Z')
    const other = createNotebook(db, { name: 'Other' })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const base = 'http://127.0.0.1:4321/api'
    const res = await app.request(`${base}/notebooks/default/books/bk/recalls`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject([{ file: DISKS, outcome: 'partial', attempts: 1 }])
    const foreign = await app.request(`${base}/notebooks/${other.id}/books/bk/recalls`)
    expect(foreign.status).toBe(404)
  })

  it('lists due recalls across the notebook with titles for Daily review', async () => {
    const { db } = await setup()
    recall(db, 'shaky', '2026-12-01T10:00:00.000Z', { gaps: 'Forgot sectors.' })
    recall(db, 'solid', '2026-12-02T10:00:00.000Z', { file: 'ch06/02-structure.md' })
    recall(db, 'partial', '2026-12-01T09:00:00.000Z', { file: 'ch06/09-gone.md' })
    const due = await notebookDueRecalls(db, 'default', new Date('2026-12-05T00:00:00.000Z'))
    expect(due).toEqual({
      items: [
        {
          chapter: 'ch06',
          file: DISKS,
          outcome: 'shaky',
          peeked: false,
          gaps: 'Forgot sectors.',
          recalledAt: '2026-12-01T10:00:00.000Z',
          attempts: 1,
          dueAt: '2026-12-02T10:00:00.000Z',
          bookId: 'bk',
          bookTitle: 'Book',
          chapterTitle: 'Chapter 6: Files',
          sectionTitle: 'Disks',
        },
      ],
      nextDueAt: '2026-12-09T10:00:00.000Z',
    })
    const other = createNotebook(db, { name: 'Other' })
    expect(await notebookDueRecalls(db, other.id, new Date('2026-12-05T00:00:00.000Z'))).toEqual({
      items: [],
      nextDueAt: null,
    })
  })

  it('serves the notebook due recalls', async () => {
    const { db } = await setup()
    recall(db, 'shaky', '2020-01-01T10:00:00.000Z')
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const base = 'http://127.0.0.1:4321/api'
    const res = await app.request(`${base}/notebooks/default/recalls/due`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      items: [{ bookId: 'bk', file: DISKS, sectionTitle: 'Disks' }],
      nextDueAt: null,
    })
    expect((await app.request(`${base}/notebooks/nope/recalls/due`)).status).toBe(404)
  })
})
