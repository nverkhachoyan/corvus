import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDigest } from '../agent/digest.ts'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { saveProgress } from './annotations.ts'
import { buildBook } from './build.ts'
import { readBook } from './meta.ts'
import {
  bookFinishBy,
  daysBetween,
  finishByProblem,
  type PlanDay,
  planDayIn,
  planLine,
  planStatus,
  setReadingPlan,
} from './plans.ts'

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
  '## Inodes',
  '',
  'An inode holds metadata.',
  '',
  '## Journals',
  '',
  'A journal survives crashes.',
  '',
].join('\n')

const DISKS = 'ch06/01-disks.md'
const STRUCTURE = 'ch06/02-structure.md'

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-plans-')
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
  const root = await writeBook(join(dir, 'books'), 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const book = await readBook(await loadSource(db, 'bk'))
  return { db, book }
}

const DEC_14: PlanDay = { date: '2026-12-14', since: new Date('2026-12-14T08:00:00Z') }

function open(db: ReturnType<typeof openMemoryDb>, file: string, iso: string) {
  saveProgress(db, 'default', 'bk', 'ch06', { file }, () => new Date(iso))
}

function setTool() {
  const found = corvusTools.find((t) => t.name === 'set_reading_plan')
  if (!found) throw new Error('Missing tool: set_reading_plan')
  return found
}

describe('reading plan dates', () => {
  it('counts calendar days and refuses dates that are not real, past or far away', () => {
    expect(daysBetween('2026-12-14', '2026-12-16')).toBe(2)
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(finishByProblem('2026-12-14', '2026-12-14')).toBeNull()
    expect(finishByProblem('2026-02-30', '2026-01-01')).toContain('is not a date')
    expect(finishByProblem('Jan 20', '2026-01-01')).toContain('is not a date')
    expect(finishByProblem('2026-12-13', '2026-12-14')).toContain('already passed')
    expect(finishByProblem('2033-01-01', '2026-12-14')).toContain('five years')
  })
})

describe('planStatus', () => {
  it('spreads the sections not opened yet across the days left, today included', async () => {
    const { db, book } = await setup()
    const plan = planStatus(db, book, '2026-12-15', DEC_14)
    expect(plan).toMatchObject({
      bookId: 'bk',
      totalSections: 4,
      sectionsLeft: 4,
      daysLeft: 2,
      todayTarget: 2,
      openedToday: 0,
    })
    expect(plan.next.map((s) => s.file)).toEqual([DISKS, STRUCTURE])
    expect(plan.next[0]).toMatchObject({ chapter: 'ch06', title: 'Disks' })
  })

  it("keeps today's share as sections are opened, and doesn't count earlier days", async () => {
    const { db, book } = await setup()
    open(db, STRUCTURE, '2026-12-13T20:00:00Z')
    open(db, DISKS, '2026-12-14T09:00:00Z')
    open(db, DISKS, '2026-12-14T10:00:00Z')
    const plan = planStatus(db, book, '2026-12-15', DEC_14)
    expect(plan).toMatchObject({ sectionsLeft: 2, todayTarget: 2, openedToday: 1 })
    expect(plan.next.map((s) => s.file)).toEqual(['ch06/03-inodes.md'])

    open(db, 'ch06/03-inodes.md', '2026-12-14T11:00:00Z')
    expect(planStatus(db, book, '2026-12-15', DEC_14)).toMatchObject({
      sectionsLeft: 1,
      openedToday: 2,
      next: [],
    })
  })

  it('spaces the sections out when there are more days than sections', async () => {
    const { db, book } = await setup()
    // 4 sections over 30 days: one every 7 days, from today.
    expect(planStatus(db, book, '2027-01-12', DEC_14)).toMatchObject({
      daysLeft: 30,
      everyDays: 7,
      todayTarget: 1,
      nextReadingDay: null,
      next: [{ file: DISKS }],
    })
    open(db, DISKS, '2026-12-14T09:00:00Z')
    expect(planStatus(db, book, '2027-01-12', DEC_14)).toMatchObject({
      todayTarget: 1,
      openedToday: 1,
      next: [],
      nextReadingDay: '2026-12-21',
    })

    const day = (date: string): PlanDay => ({ date, since: new Date(`${date}T08:00:00Z`) })
    expect(planStatus(db, book, '2027-01-12', day('2026-12-15'))).toMatchObject({
      everyDays: 9,
      todayTarget: 0,
      next: [],
      nextReadingDay: '2026-12-21',
    })
    expect(planLine(planStatus(db, book, '2027-01-12', day('2026-12-15')), '2026-12-15')).toBe(
      'Reading plan: finish by 2027-01-12, 3 of 4 sections not opened yet, 29 days left, about 1 section every 9 days (nothing due today; the next section is due 2026-12-21).',
    )
    expect(planStatus(db, book, '2027-01-12', day('2026-12-21'))).toMatchObject({
      todayTarget: 1,
      next: [{ file: STRUCTURE }],
    })
  })

  it('walks a spread-out plan to the finish date when the learner keeps up', async () => {
    const { db, book } = await setup()
    const readDays: string[] = []
    for (let i = 0; i < 30; i++) {
      const date = new Date(Date.UTC(2026, 11, 14 + i)).toISOString().slice(0, 10)
      const day: PlanDay = { date, since: new Date(`${date}T08:00:00Z`) }
      const plan = planStatus(db, book, '2027-01-12', day)
      if (plan.next[0]) {
        readDays.push(date)
        open(db, plan.next[0].file, `${date}T18:00:00Z`)
      }
    }
    expect(readDays).toEqual(['2026-12-14', '2026-12-21', '2026-12-29', '2027-01-06'])
  })

  it('keeps the last section due every day once its spacing is up', async () => {
    const { db, book } = await setup()
    open(db, DISKS, '2026-12-13T20:00:00Z')
    open(db, STRUCTURE, '2026-12-13T21:00:00Z')
    open(db, 'ch06/03-inodes.md', '2026-12-13T22:00:00Z')
    // Three opened yesterday, so the last one waits out its spacing, then stays due until read.
    expect(planStatus(db, book, '2027-06-01', DEC_14)).toMatchObject({
      sectionsLeft: 1,
      daysLeft: 170,
      todayTarget: 0,
      nextReadingDay: '2027-03-09',
    })
    const due = (date: string): PlanDay => ({ date, since: new Date(`${date}T08:00:00Z`) })
    expect(planStatus(db, book, '2027-06-01', due('2027-03-08'))).toMatchObject({ todayTarget: 0 })
    expect(planStatus(db, book, '2027-06-01', due('2027-03-09'))).toMatchObject({ todayTarget: 1 })
    expect(planStatus(db, book, '2027-06-01', due('2027-04-20'))).toMatchObject({ todayTarget: 1 })
  })

  it('puts everything left on today once the date has passed', async () => {
    const { db, book } = await setup()
    open(db, DISKS, '2026-12-01T09:00:00Z')
    expect(planStatus(db, book, '2026-12-10', DEC_14)).toMatchObject({
      daysLeft: 0,
      sectionsLeft: 3,
      todayTarget: 3,
    })
  })
})

describe('reading plan routes', () => {
  it('sets, lists and removes a plan for the day the request names', async () => {
    const { db } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const base = 'http://127.0.0.1:4321/api/notebooks'
    const day = `day=2026-12-14&since=${encodeURIComponent('2026-12-14T08:00:00Z')}`
    const put = (body: unknown, nb = 'default') =>
      app.request(`${base}/${nb}/books/bk/plan?${day}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    expect((await put({ finishBy: '2026-12-01' })).status).toBe(400)
    expect((await put({ finishBy: '2026-12-20' }, other.id)).status).toBe(404)
    const set = await put({ finishBy: '2026-12-17' })
    expect(set.status).toBe(200)
    expect(await set.json()).toEqual({ bookId: 'bk', finishBy: '2026-12-17' })

    const listed = await app.request(`${base}/default/plans?${day}`)
    expect(await listed.json()).toMatchObject([
      { bookId: 'bk', bookTitle: 'Book', finishBy: '2026-12-17', daysLeft: 4, todayTarget: 1 },
    ])
    expect((await app.request(`${base}/default/plans?day=soon`)).status).toBe(400)
    expect(await (await app.request(`${base}/${other.id}/plans?${day}`)).json()).toEqual([])

    const removed = await app.request(`${base}/default/books/bk/plan`, { method: 'DELETE' })
    expect(removed.status).toBe(200)
    expect(bookFinishBy(db, 'bk')).toBeNull()
  })
})

describe('set_reading_plan', () => {
  it('sets and removes a plan, and the digest shows it', async () => {
    const { db } = await setup()
    const ctx = createToolContext(db, 'default')
    const today = planDayIn(new Date(), null).date
    const result = await setTool().run(ctx, { source: 'bk', finish_by: today })
    expect(result).toContain(`Set. Reading plan: finish by ${today}, 4 of 4 sections`)
    expect(result).toContain(`next "Disks" (bk:${DISKS})`)
    expect(bookFinishBy(db, 'bk')).toBe(today)

    const digest = await buildDigest(db, 'default', (id) => loadSource(db, id))
    expect(digest.text).toContain(`Reading plan: finish by ${today}`)

    await expect(setTool().run(ctx, { source: 'bk', finish_by: '2000-01-01' })).rejects.toThrow(
      'Not set: 2000-01-01 has already passed',
    )
    await expect(setTool().run(ctx, { source: 'nope', finish_by: today })).rejects.toThrow(
      'There is no book "nope"',
    )
    expect(await setTool().run(ctx, { source: 'bk' })).toBe('Removed the reading plan for "Book".')
    expect(await setTool().run(ctx, { source: 'bk' })).toBe('"Book" had no reading plan.')
  })

  it('says when the date has passed', async () => {
    const { db } = await setup()
    setReadingPlan(db, { notebookId: 'default', bookId: 'bk', finishBy: '2026-12-01' })
    const digest = await buildDigest(db, 'default', (id) => loadSource(db, id), {
      now: new Date(2026, 11, 14, 12),
    })
    expect(digest.text).toContain('the date has passed (today is 2026-12-14)')
  })

  describe("on the learner's clock", () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    // 4 PM on Dec 14 in California, already Dec 15 on a server in UTC or Kiritimati.
    const LA_AFTERNOON = new Date('2026-12-15T00:00:00.000Z')
    const run = (timeZone: string, finishBy: string, db: Parameters<typeof createToolContext>[0]) =>
      setTool().run(createToolContext(db, 'default', { threadId: null, model: null, timeZone }), {
        source: 'bk',
        finish_by: finishBy,
      })

    it('takes a finish date of today in the learner zone', async () => {
      const { db } = await setup()
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(LA_AFTERNOON)
      await expect(run('Pacific/Kiritimati', '2026-12-14', db)).rejects.toThrow(
        'Not set: 2026-12-14 has already passed (today is 2026-12-15).',
      )
      expect(await run('America/Los_Angeles', '2026-12-14', db)).toContain(
        'finish by 2026-12-14, 4 of 4 sections not opened yet, 1 day left',
      )
      expect(await run('America/Los_Angeles', '2026-12-15', db)).toContain('2 days left')
    })

    it("counts the digest's today and plan days in the learner zone", async () => {
      const { db } = await setup()
      setReadingPlan(db, { notebookId: 'default', bookId: 'bk', finishBy: '2026-12-15' })
      const digest = (timeZone: string) =>
        buildDigest(db, 'default', (id) => loadSource(db, id), { now: LA_AFTERNOON, timeZone })
      const la = (await digest('America/Los_Angeles')).text
      expect(la).toContain('Today is Monday 2026-12-14.')
      expect(la).toContain('2 days left, about 2 a day')
      const kiritimati = (await digest('Pacific/Kiritimati')).text
      expect(kiritimati).toContain('Today is Tuesday 2026-12-15.')
      expect(kiritimati).toContain('1 day left, about 4 a day')
    })
  })
})
