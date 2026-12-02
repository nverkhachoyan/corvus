import type { IngestJobDto } from '@corvus/shared/ingest'
import { describe, expect, it } from 'vitest'
import {
  addRow,
  ageLabel,
  bookIdFrom,
  chaptersFromRows,
  jobStage,
  pageOf,
  progressFraction,
  progressLabel,
  removeRow,
  rowProblems,
  rowsFromChapters,
  statusLabel,
  summaryLine,
  titleFromFile,
  updateRow,
} from './pdfJob.logic.ts'

const THREE = [
  { number: '01', title: 'Chapter I', first: 4, last: 30 },
  { number: '02', title: 'Chapter II', first: 31, last: 58 },
  { number: '03', title: 'Chapter III', first: 59, last: 87 },
]

function job(patch: Partial<IngestJobDto> = {}): IngestJobDto {
  return {
    id: 'j',
    file: 'the-metamorphosis.pdf',
    pageCount: 88,
    outline: true,
    status: 'ready',
    chapters: THREE,
    extracted: null,
    agent: null,
    progress: null,
    summary: null,
    agentSummary: null,
    error: null,
    target: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...patch,
  }
}

describe('chapter rows', () => {
  it('round-trips chapters and keeps a page that is not a number as NaN', () => {
    const rows = rowsFromChapters(THREE)
    expect(chaptersFromRows(rows)).toEqual(THREE)
    const edited = updateRow(rows, rows[0]?.key ?? '', { first: '4a', title: '  I  ' })
    expect(chaptersFromRows(edited)[0]).toEqual({
      number: '01',
      title: 'I',
      first: Number.NaN,
      last: 30,
    })
    expect(rowProblems(edited, 88)).toEqual(['Chapter 01 needs a first and a last page'])
    expect(rowProblems(rows, 88)).toEqual([])
  })

  it('adds a chapter after the last one and removes one', () => {
    const rows = rowsFromChapters(THREE.slice(0, 2))
    const added = addRow(rows, 88)
    expect(chaptersFromRows(added)[2]).toEqual({ number: '03', title: '', first: 59, last: 88 })
    expect(chaptersFromRows(addRow([], 10))).toEqual([
      { number: '01', title: '', first: 1, last: 10 },
    ])
    expect(removeRow(added, added[0]?.key ?? '').length).toBe(2)
  })

  it('reads a page field as one of the PDF pages, or not', () => {
    expect(pageOf('12', 88)).toBe(12)
    expect(pageOf(' 7 ', 88)).toBe(7)
    expect(pageOf('0', 88)).toBeNull()
    expect(pageOf('89', 88)).toBeNull()
    expect(pageOf('', 88)).toBeNull()
  })
})

describe('jobStage', () => {
  it('follows the job and whether the rows still match what was extracted', () => {
    const rows = rowsFromChapters(THREE)
    expect(jobStage(job(), rows)).toBe('review')
    expect(jobStage(job({ status: 'extracting' }), rows)).toBe('extracting')
    expect(jobStage(job({ status: 'failed' }), rows)).toBe('failed')
    expect(jobStage(job({ status: 'extracted', extracted: THREE }), rows)).toBe('extracted')
    const edited = updateRow(rows, rows[2]?.key ?? '', { last: '86' })
    expect(jobStage(job({ status: 'extracted', extracted: THREE }), edited)).toBe('changed')
  })
})

describe('progress and summary', () => {
  it('says where a running job is', () => {
    expect(progressLabel(null)).toBe('Starting')
    expect(progressLabel({ phase: 'pages', done: 0, total: 84 })).toBe('Starting')
    expect(progressLabel({ phase: 'pages', done: 34, total: 84 })).toBe('Reading page 34 of 84')
    expect(progressLabel({ phase: 'chapters', done: 2, total: 3 })).toBe('Writing chapter 2 of 3')
    expect(progressLabel({ phase: 'agent', done: 0, total: 0 })).toBe('Agent pass: starting')
    expect(progressLabel({ phase: 'agent', done: 3, total: 9 })).toBe('Agent pass: page 3 of 9')
    expect(progressFraction({ phase: 'pages', done: 42, total: 84 })).toBeCloseTo(0.45)
    expect(progressFraction({ phase: 'chapters', done: 3, total: 3 })).toBe(1)
    expect(progressFraction(null)).toBe(0)
  })

  it('sums up an extraction', () => {
    const summary = {
      chapters: [
        { number: '01', title: 'I', blocks: 61, figures: 0 },
        { number: '02', title: 'II', blocks: 130, figures: 1 },
      ],
      flags: 2,
      seconds: 21.6,
    }
    expect(summaryLine(job({ summary }))).toBe(
      '2 chapters · 191 blocks · 1 figure · 2 to check (22 s)',
    )
    expect(summaryLine(job({ summary: { ...summary, flags: 0 } }))).toContain('nothing to check')
  })

  it('labels a job in the list', () => {
    expect(statusLabel(job())).toBe('Chapters to review')
    expect(statusLabel(job({ status: 'extracted' }))).toBe('Ready to add')
    expect(
      statusLabel(
        job({ status: 'extracted', target: { book: 'b', chapter: '01', notebookId: 'n' } }),
      ),
    ).toBe('Ready to replace the chapter')
    expect(statusLabel(job({ status: 'failed', error: 'Cancelled' }))).toBe('Cancelled')
    expect(statusLabel(job({ status: 'failed', error: 'x' }))).toBe('Failed')
  })
})

describe('names', () => {
  it('makes a title from a file name and an id from a title', () => {
    expect(titleFromFile('the-metamorphosis.pdf')).toBe('The Metamorphosis')
    expect(titleFromFile('06_overview of files.PDF')).toBe('06 Overview Of Files')
    expect(bookIdFrom('The Metamorphosis', [])).toBe('the-metamorphosis')
    expect(bookIdFrom('The Metamorphosis', ['the-metamorphosis'])).toBe('the-metamorphosis-2')
    expect(bookIdFrom('Ça va?', [])).toBe('ca-va')
    expect(bookIdFrom('???', [])).toBe('book')
  })

  it('says how long ago', () => {
    const now = new Date('2026-12-03T12:00:00.000Z')
    expect(ageLabel('2026-12-03T11:59:40.000Z', now)).toBe('just now')
    expect(ageLabel('2026-12-03T11:15:00.000Z', now)).toBe('45 min ago')
    expect(ageLabel('2026-12-03T07:00:00.000Z', now)).toBe('5 h ago')
    expect(ageLabel('2026-12-02T10:00:00.000Z', now)).toBe('yesterday')
    expect(ageLabel('2026-11-29T10:00:00.000Z', now)).toBe('4 days ago')
  })
})
