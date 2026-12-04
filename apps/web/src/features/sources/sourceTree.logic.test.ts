import { describe, expect, it } from 'vitest'
import { makeSource } from '../../test/fakeApi.ts'
import {
  changeLetter,
  changeMarks,
  parseExpanded,
  sortSources,
  sourceDetail,
  sourceDetailParts,
  toggleExpanded,
} from './sourceTree.logic.ts'

describe('changeLetter', () => {
  it('maps porcelain statuses to one letter', () => {
    expect(changeLetter(' M')).toBe('M')
    expect(changeLetter('MM')).toBe('M')
    expect(changeLetter('??')).toBe('U')
    expect(changeLetter('A ')).toBe('A')
    expect(changeLetter(' D')).toBe('D')
    expect(changeLetter('R ')).toBe('R')
  })
})

describe('changeMarks', () => {
  it('marks changed files and every folder above them', () => {
    const marks = changeMarks([{ path: 'ch6/ex/load_buf.c', status: ' M' }])
    expect(marks.file('ch6/ex/load_buf.c')).toBe('M')
    expect(marks.file('ch6/ex/other.c')).toBeNull()
    expect(marks.dir('ch6')).toBe(true)
    expect(marks.dir('ch6/ex')).toBe(true)
    expect(marks.dir('ch5')).toBe(false)
    expect(marks.dir('ch')).toBe(false)
  })

  it('treats everything under an untracked folder as untracked', () => {
    const marks = changeMarks([{ path: 'ch7/', status: '??' }])
    expect(marks.dir('ch7')).toBe(true)
    expect(marks.dir('ch7/sub')).toBe(true)
    expect(marks.file('ch7/sub/a.c')).toBe('U')
    expect(marks.file('ch70/a.c')).toBeNull()
  })

  it('marks nothing without changes', () => {
    const marks = changeMarks([])
    expect(marks.file('a.c')).toBeNull()
    expect(marks.dir('a')).toBe(false)
  })
})

describe('sourceDetailParts', () => {
  it('splits the detail into pieces the rail can drop whole', () => {
    expect(sourceDetailParts(makeSource())).toEqual(['main', '40a0210'])
    expect(sourceDetailParts(makeSource({ kind: 'folder', git: null, files: 3 }))).toEqual([
      '3 files',
    ])
  })
})

describe('sourceDetail', () => {
  it('shows branch and short head for git sources', () => {
    expect(sourceDetail(makeSource())).toBe('main 40a0210')
    expect(
      sourceDetail(
        makeSource({ git: { branch: null, head: 'abcdef123456', uncommitted: 0, changes: [] } }),
      ),
    ).toBe('detached abcdef1')
  })

  it('shows the file count for folders', () => {
    expect(sourceDetail(makeSource({ kind: 'folder', git: null, files: 12 }))).toBe('12 files')
    expect(sourceDetail(makeSource({ kind: 'folder', git: null, files: 1 }))).toBe('1 file')
  })

  it('shows the size of an uploaded file', () => {
    expect(
      sourceDetail(
        makeSource({ kind: 'file', git: null, file: { path: 'notes.md', bytes: 2048 } }),
      ),
    ).toBe('2.0 KB')
  })
})

describe('sortSources', () => {
  it('puts repositories first, then books, then folders and files by name', () => {
    const book = (id: string, title: string) =>
      makeSource({ id, kind: 'book', git: null, book: { title, chapters: [] } })
    const sorted = sortSources([
      makeSource({ id: 'notes', kind: 'file', git: null }),
      book('b1', 'Operating Systems'),
      makeSource({ id: 'zeta', kind: 'git' }),
      makeSource({ id: 'Archive', kind: 'folder', git: null }),
      book('b2', 'compilers'),
      makeSource({ id: 'alpha', kind: 'git' }),
    ])
    expect(sorted.map((s) => s.id)).toEqual(['alpha', 'zeta', 'b2', 'b1', 'Archive', 'notes'])
  })
})

describe('expanded nodes', () => {
  it('parses stored lists defensively', () => {
    expect(parseExpanded(null).size).toBe(0)
    expect(parseExpanded('nope').size).toBe(0)
    expect(parseExpanded('{"a":1}').size).toBe(0)
    expect([...parseExpanded('["s:", 3, "s:ch6"]')]).toEqual(['s:', 's:ch6'])
  })

  it('collapsing a folder forgets the folders inside it', () => {
    const start = new Set(['s:', 's:ch6', 's:ch6/ex', 's:ch60', 't:'])
    expect([...toggleExpanded(start, 's:ch6')].sort()).toEqual(['s:', 's:ch60', 't:'])
    expect([...toggleExpanded(start, 's:')].sort()).toEqual(['t:'])
    expect([...toggleExpanded(new Set(), 's:ch5')]).toEqual(['s:ch5'])
  })
})
