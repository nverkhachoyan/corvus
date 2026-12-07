import { describe, expect, it } from 'vitest'
import {
  agentEditOf,
  blockOfFlag,
  type ExtractedFlag,
  flagImagePath,
  listBookFlags,
  listEdits,
  listOverrides,
  parseFlagsFile,
  reopenFixedFlags,
  replaceChapterFlags,
  saveEdits,
  saveOverride,
  setBlockFlagsFixed,
  setFlagStatus,
} from './book-flags.ts'
import { splitChapter } from './books.ts'
import { openMemoryDb } from './store/index.ts'

function sampleFlag(over: Partial<ExtractedFlag> = {}): ExtractedFlag {
  return {
    id: 'f1',
    chapter: '06',
    page: 2,
    pdf_page: 2,
    kind: 'hyphen',
    reason: 'line-end hyphen',
    block: 'A platter is a disk.',
    line: 4,
    image: 'flags/page-002.png',
    ...over,
  }
}

function seedBook(db: ReturnType<typeof openMemoryDb>, id = 'bk'): void {
  db.prepare(
    `INSERT INTO sources (id, notebook_id, kind, root_path, config_json)
     VALUES (?, 'default', 'book', '/tmp/bk', '{}')`,
  ).run(id)
}

describe('parseFlagsFile and flagImagePath', () => {
  it('parses a version 1 flags file and maps image paths into the chapter folder', () => {
    const flags = parseFlagsFile(JSON.stringify({ version: 1, flags: [sampleFlag()] }))
    expect(flags).toHaveLength(1)
    expect(flags[0]?.kind).toBe('hyphen')
    expect(flagImagePath('ch06', 'flags/page-002.png')).toBe('flags/ch06/page-002.png')
  })

  it('rejects unsupported versions or malformed image paths', () => {
    expect(() => parseFlagsFile(JSON.stringify({ version: 2, flags: [] }))).toThrow()
    expect(() =>
      parseFlagsFile(
        JSON.stringify({ version: 1, flags: [sampleFlag({ image: 'other/page-002.png' })] }),
      ),
    ).toThrow()
  })
})

describe('blockOfFlag', () => {
  const md = [
    '# Chapter 6: Files',
    '',
    'Intro line.',
    '',
    '## Disks',
    '',
    'First paragraph.',
    'Second line of paragraph.',
    '',
    'Last paragraph.',
    '',
  ].join('\n')
  const split = splitChapter('ch06', md)

  it('matches the block containing the line, falls forward over blank lines, and returns null for page flags or lines past the end', () => {
    const inside = blockOfFlag(split, sampleFlag({ line: 7 }))
    expect(inside?.text).toContain('First paragraph.')

    const between = blockOfFlag(split, sampleFlag({ line: 8 }))
    expect(between?.text).toContain('Last paragraph.')

    expect(blockOfFlag(split, sampleFlag({ line: null }))).toBeNull()
    expect(blockOfFlag(split, sampleFlag({ line: 99 }))).toBeNull()
  })
})

describe('flag listing, replacement, and status transitions', () => {
  it('orders open flags before resolved ones and filters by chapter', () => {
    const db = openMemoryDb()
    seedBook(db)
    const blockA = {
      start: 0,
      end: 1,
      kind: 'other' as const,
      level: null,
      title: null,
      text: 'A',
      id: 'baaaaaa',
      hash: 'ha',
    }
    const blockB = { ...blockA, id: 'bbbbbbb', hash: 'hb' }

    replaceChapterFlags(
      db,
      'bk',
      'ch06',
      [
        {
          block: blockA,
          kind: 'hyphen',
          reason: 'p5',
          pdfPage: 5,
          image: 'flags/ch06/page-005.png',
        },
        {
          block: blockB,
          kind: 'table',
          reason: 'p2',
          pdfPage: 2,
          image: 'flags/ch06/page-002.png',
        },
      ],
      '2026-01-01T00:00:00.000Z',
    )
    replaceChapterFlags(
      db,
      'bk',
      'ch07',
      [{ block: null, kind: 'no-text', reason: 'p1', pdfPage: 1, image: null }],
      '2026-01-01T00:00:00.000Z',
    )

    const initial = listBookFlags(db, 'bk')
    expect(initial.map((f) => [f.chapter, f.pdfPage, f.status])).toEqual([
      ['ch06', 2, 'open'],
      ['ch06', 5, 'open'],
      ['ch07', 1, 'open'],
    ])

    const settled = setFlagStatus(
      db,
      'bk',
      initial[0]?.id ?? '',
      'accepted',
      '2026-01-02T00:00:00.000Z',
    )
    expect(settled.status).toBe('accepted')
    expect(settled.resolvedAt).toBe('2026-01-02T00:00:00.000Z')

    expect(listBookFlags(db, 'bk').map((f) => [f.chapter, f.pdfPage, f.status])).toEqual([
      ['ch06', 5, 'open'],
      ['ch07', 1, 'open'],
      ['ch06', 2, 'accepted'],
    ])
    expect(listBookFlags(db, 'bk', { chapter: 'ch06' }).map((f) => f.pdfPage)).toEqual([5, 2])

    const reopened = setFlagStatus(db, 'bk', settled.id, 'open')
    expect(reopened.status).toBe('open')
    expect(reopened.resolvedAt).toBeNull()

    expect(() => setFlagStatus(db, 'bk', 'f_missing', 'accepted')).toThrow(/No flag f_missing/)
  })

  it('preserves settled flags across replacement when kind and hash match, and supports caller transactions', () => {
    const db = openMemoryDb()
    seedBook(db)
    const blockA = {
      start: 0,
      end: 1,
      kind: 'other' as const,
      level: null,
      title: null,
      text: 'A',
      id: 'baaaaaa',
      hash: 'ha',
    }
    const blockB = { ...blockA, id: 'bbbbbbb', hash: 'hb' }

    replaceChapterFlags(db, 'bk', 'ch06', [
      { block: blockA, kind: 'hyphen', reason: 'r1', pdfPage: 1, image: null },
      { block: blockB, kind: 'table', reason: 'r2', pdfPage: 2, image: null },
      { block: null, kind: 'no-text', reason: 'r3', pdfPage: 3, image: null },
    ])
    const [f1, f2, f3] = listBookFlags(db, 'bk')
    setFlagStatus(db, 'bk', f1?.id ?? '', 'accepted', '2026-01-02T00:00:00.000Z')
    setFlagStatus(db, 'bk', f2?.id ?? '', 'fixed', '2026-01-03T00:00:00.000Z')
    setFlagStatus(db, 'bk', f3?.id ?? '', 'accepted', '2026-01-04T00:00:00.000Z')

    db.exec('BEGIN')
    const counts = replaceChapterFlags(
      db,
      'bk',
      'ch06',
      [
        { block: blockA, kind: 'hyphen', reason: 'r1', pdfPage: 1, image: null },
        {
          block: { ...blockB, hash: 'hb-changed' },
          kind: 'table',
          reason: 'r2',
          pdfPage: 2,
          image: null,
        },
        { block: null, kind: 'no-text', reason: 'r3', pdfPage: 3, image: null },
      ],
      '2026-01-05T00:00:00.000Z',
      false,
    )
    db.exec('COMMIT')

    expect(counts).toEqual({ open: 2, settled: 1 })
    const after = listBookFlags(db, 'bk')
    expect(after.map((f) => [f.kind, f.status, f.resolvedAt])).toEqual([
      ['table', 'open', null],
      ['no-text', 'open', null],
      ['hyphen', 'accepted', '2026-01-02T00:00:00.000Z'],
    ])
  })

  it('marks only open flags fixed on a block and reopens fixed flags when hash matches', () => {
    const db = openMemoryDb()
    seedBook(db)
    const blockA = {
      start: 0,
      end: 1,
      kind: 'other' as const,
      level: null,
      title: null,
      text: 'A',
      id: 'baaaaaa',
      hash: 'ha',
    }
    const blockB = { ...blockA, id: 'bbbbbbb', hash: 'hb' }

    replaceChapterFlags(db, 'bk', 'ch06', [
      { block: blockA, kind: 'hyphen', reason: 'r1', pdfPage: 1, image: null },
      { block: blockA, kind: 'code', reason: 'r2', pdfPage: 1, image: null },
      { block: blockB, kind: 'table', reason: 'r3', pdfPage: 2, image: null },
    ])
    const [, codeFlag] = listBookFlags(db, 'bk')
    setFlagStatus(db, 'bk', codeFlag?.id ?? '', 'accepted', '2026-01-02T00:00:00.000Z')

    setBlockFlagsFixed(db, 'bk', 'baaaaaa', '2026-01-03T00:00:00.000Z')
    expect(listBookFlags(db, 'bk').map((f) => [f.kind, f.status])).toEqual([
      ['table', 'open'],
      ['hyphen', 'fixed'],
      ['code', 'accepted'],
    ])

    const reopened = reopenFixedFlags(db, 'bk', 'ch06', [{ id: 'bnewid1', hash: 'ha' }])
    expect(reopened).toBe(1)
    expect(listBookFlags(db, 'bk').map((f) => [f.kind, f.status, f.blockId])).toEqual([
      ['hyphen', 'open', 'bnewid1'],
      ['table', 'open', 'bbbbbbb'],
      ['code', 'accepted', 'baaaaaa'],
    ])
  })
})

describe('override tracking', () => {
  it('lists overrides oldest first, folds chained edits, and deletes when reverted to original', () => {
    const db = openMemoryDb()
    seedBook(db)

    saveOverride(
      db,
      {
        bookId: 'bk',
        chapter: 'ch06',
        blockId: 'b111111',
        pdfPage: 2,
        oldText: 'v0',
        newText: 'v1',
      },
      '2026-01-01T00:00:00.000Z',
    )
    saveOverride(
      db,
      {
        bookId: 'bk',
        chapter: 'ch07',
        blockId: 'b222222',
        pdfPage: 1,
        oldText: 'a0',
        newText: 'a1',
      },
      '2026-01-02T00:00:00.000Z',
    )
    expect(listOverrides(db, 'bk').map((o) => [o.chapter, o.oldText, o.newText])).toEqual([
      ['ch06', 'v0', 'v1'],
      ['ch07', 'a0', 'a1'],
    ])
    expect(listOverrides(db, 'bk', 'ch06')).toHaveLength(1)

    // Folding a second fix on v1 -> v2 updates the existing override in place.
    saveOverride(
      db,
      {
        bookId: 'bk',
        chapter: 'ch06',
        blockId: 'b333333',
        pdfPage: 2,
        oldText: 'v1',
        newText: 'v2',
      },
      '2026-01-03T00:00:00.000Z',
    )
    expect(listOverrides(db, 'bk', 'ch06').map((o) => [o.blockId, o.oldText, o.newText])).toEqual([
      ['b333333', 'v0', 'v2'],
    ])

    // Editing back to v0 deletes the folded override.
    saveOverride(
      db,
      {
        bookId: 'bk',
        chapter: 'ch06',
        blockId: 'b333333',
        pdfPage: 2,
        oldText: 'v2',
        newText: 'v0',
      },
      '2026-01-04T00:00:00.000Z',
    )
    expect(listOverrides(db, 'bk', 'ch06')).toEqual([])
  })
})

describe('agent edits and lookup', () => {
  const baseEdit = {
    chapter: 'ch06',
    pdfPage: 3,
    provider: 'claude-code',
    model: 'sonnet',
    status: 'accepted' as const,
    reason: null,
    oldText: 'old page',
    newText: 'fixed page',
    at: '2026-01-01T00:00:00.000Z',
  }

  it('deduplicates identical edits, replaces older accepted edits for the same page text, and looks up the latest accepted edit', () => {
    const db = openMemoryDb()
    seedBook(db)

    saveEdits(db, 'bk', [])
    expect(listEdits(db, 'bk')).toEqual([])

    saveEdits(db, 'bk', [
      baseEdit,
      { ...baseEdit, pdfPage: 2, status: 'refused', reason: 'wording changed', newText: 'bad' },
    ])
    // Exact duplicate is ignored.
    saveEdits(db, 'bk', [baseEdit])
    expect(listEdits(db, 'bk')).toHaveLength(2)

    // Newer accepted edit for same chapter/page/oldText replaces the older one.
    saveEdits(db, 'bk', [
      { ...baseEdit, model: 'opus', newText: 'better page', at: '2026-01-02T00:00:00.000Z' },
    ])
    const edits = listEdits(db, 'bk')
    expect(edits.map((e) => [e.pdfPage, e.status, e.model, e.newText])).toEqual([
      [2, 'refused', 'sonnet', 'bad'],
      [3, 'accepted', 'opus', 'better page'],
    ])
    expect(listEdits(db, 'bk', 'ch07')).toEqual([])

    expect(agentEditOf(edits, 'ch06', 3)).toEqual({
      model: 'opus',
      oldText: 'old page',
      newText: 'better page',
    })
    expect(agentEditOf(edits, 'ch06', 2)).toBeNull()
    expect(agentEditOf(edits, 'ch07', 3)).toBeNull()
  })
})
