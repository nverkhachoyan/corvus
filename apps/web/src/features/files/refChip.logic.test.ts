import { describe, expect, it } from 'vitest'
import { blockChipLabel, blockPreview, blockRef } from './refChip.logic.ts'

const FILE = [
  '<a id="the-statx-system-call"></a>',
  '',
  '<!-- b:b416e2 -->',
  '## The `statx()` System Call',
  '',
  '<!-- book-page: 281 -->',
  '',
  '<!-- b:a4ae5c -->',
  'The `statx()` man page informs us that it is an extended version of `stat()`.',
  '',
  '<!-- b:f7d0f7 -->',
  'Let us examine the prototype.',
  '',
].join('\n')

describe('blockRef', () => {
  it('reads a book paragraph ref', () => {
    expect(blockRef('book:ch06/09-the-statx-system-call.md#ba4ae5c')).toEqual({
      path: 'ch06/09-the-statx-system-call.md',
      block: 'ba4ae5c',
    })
  })

  it('ignores line refs and files outside a book', () => {
    expect(blockRef('book:ch06/09-the-statx-system-call.md#L4-9')).toBeNull()
    expect(blockRef('sysprog:src/main.c#L4')).toBeNull()
    expect(blockRef('notes:README.md#ba4ae5c')).toBeNull()
  })
})

describe('blockPreview', () => {
  it('finds the section title, the printed page and the paragraph', () => {
    expect(blockPreview(FILE, 'ba4ae5c')).toEqual({
      section: 'The statx() System Call',
      page: 281,
      text: 'The `statx()` man page informs us that it is an extended version of `stat()`.',
    })
  })

  it('has no text for a block the file no longer holds', () => {
    expect(blockPreview(FILE, 'b000000').text).toBeNull()
  })
})

describe('blockChipLabel', () => {
  const ref = { path: 'ch06/09-the-statx-system-call.md', block: 'ba4ae5c' }

  it('names the section from its file before it is read', () => {
    expect(blockChipLabel(ref, null)).toBe('The statx system call')
  })

  it('names the section and page once it is read', () => {
    expect(blockChipLabel(ref, blockPreview(FILE, 'ba4ae5c'))).toBe(
      'The statx() System Call · p. 281',
    )
  })

  it('shortens a long section title', () => {
    const label = blockChipLabel(ref, {
      section: 'Retrieving File Status Information With the Extended Interface',
      page: null,
      text: null,
    })
    expect(label.length).toBeLessThanOrEqual(36)
    expect(label.endsWith('…')).toBe(true)
  })
})
