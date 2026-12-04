import { describe, expect, it } from 'vitest'
import { bookChipLabel, bookPreview, bookRef } from './refChip.logic.ts'

const FILE = [
  '<a id="the-statx-system-call"></a>',
  '',
  '<!-- b:b416e2 -->',
  '## The `statx()` System Call',
  '',
  '<!-- source: x.pdf | full-pdf-page: 281 | book-page: 281 -->',
  '',
  '<!-- b:a4ae5c -->',
  'The `statx()` man page informs us that it is an extended version of `stat()`.',
  '',
  '<!-- b:f7d0f7 -->',
  'Let us examine the prototype.',
  '',
].join('\n')
const PATH = 'ch06/09-the-statx-system-call.md'

describe('bookRef', () => {
  it('reads a paragraph, a line range or a whole section', () => {
    expect(bookRef(`book:${PATH}#ba4ae5c`)).toEqual({ path: PATH, block: 'ba4ae5c', lines: null })
    expect(bookRef(`book:${PATH}#L9-12`)).toEqual({
      path: PATH,
      block: null,
      lines: { start: 9, end: 12 },
    })
    expect(bookRef(`book:${PATH}`)).toEqual({ path: PATH, block: null, lines: null })
  })

  it('ignores files outside a book and malformed fragments', () => {
    expect(bookRef('sysprog:src/main.c#L4')).toBeNull()
    expect(bookRef('notes:README.md#ba4ae5c')).toBeNull()
    expect(bookRef(`book:${PATH}#L9-2`)).toBeNull()
  })
})

describe('bookPreview', () => {
  it('finds the section title, the printed page and the paragraph', () => {
    expect(bookPreview(FILE, { path: PATH, block: 'ba4ae5c', lines: null })).toEqual({
      section: 'The statx() System Call',
      page: 281,
      text: 'The `statx()` man page informs us that it is an extended version of `stat()`.',
    })
  })

  it('reads cited lines without their markers, on the page they sit on', () => {
    expect(bookPreview(FILE, { path: PATH, block: null, lines: { start: 8, end: 12 } })).toEqual({
      section: 'The statx() System Call',
      page: 281,
      text: 'The `statx()` man page informs us that it is an extended version of `stat()`.\n\nLet us examine the prototype.',
    })
  })

  it('opens a whole section on its first paragraph', () => {
    expect(bookPreview(FILE, { path: PATH, block: null, lines: null }).text).toBe(
      'The `statx()` man page informs us that it is an extended version of `stat()`.',
    )
  })

  it('gives the blocks above the first page marker the page the section opens on', () => {
    expect(bookPreview(FILE, { path: PATH, block: 'bb416e2', lines: null }).page).toBeNull()
    expect(bookPreview(FILE, { path: PATH, block: 'bb416e2', lines: null }, 280).page).toBe(280)
    expect(
      bookPreview(FILE, { path: PATH, block: null, lines: { start: 3, end: 4 } }, 280).page,
    ).toBe(280)
    expect(bookPreview(FILE, { path: PATH, block: 'ba4ae5c', lines: null }, 280).page).toBe(281)
  })

  it('has no text for a block the file no longer holds', () => {
    expect(bookPreview(FILE, { path: PATH, block: 'b000000', lines: null }).text).toBeNull()
  })
})

describe('bookChipLabel', () => {
  const ref = { path: PATH, block: 'ba4ae5c', lines: null }

  it('names the section from its file before it is read', () => {
    expect(bookChipLabel(ref, null)).toBe('The statx system call')
  })

  it('names the section and page once it is read', () => {
    expect(bookChipLabel(ref, bookPreview(FILE, ref))).toBe('The statx() System Call · p. 281')
  })

  it('shortens a long section title', () => {
    const label = bookChipLabel(ref, {
      section: 'Retrieving File Status Information With the Extended Interface',
      page: null,
      text: null,
    })
    expect(label.length).toBeLessThanOrEqual(36)
    expect(label.endsWith('…')).toBe(true)
  })
})
