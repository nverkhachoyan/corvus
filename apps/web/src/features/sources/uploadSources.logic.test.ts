import { describe, expect, it } from 'vitest'
import { formatBytes, idFromFileName, rejectReason, resolveIds } from './uploadSources.logic.ts'

function picked(name: string, idDraft: string | null = null) {
  return { file: new File(['x'], name), idDraft }
}

describe('rejectReason', () => {
  it('accepts Markdown up to 512 KB', () => {
    expect(rejectReason('notes.md', 10)).toBeNull()
    expect(rejectReason('Notes.MARKDOWN', 10)).toBeNull()
    expect(rejectReason('page.mdx', 512 * 1024)).toBeNull()
  })

  it('rejects other kinds and big files', () => {
    expect(rejectReason('scan.pdf', 10)).toBe('Not a Markdown file')
    expect(rejectReason('md', 10)).toBe('Not a Markdown file')
    expect(rejectReason('.md', 10)).toBe('Not a Markdown file')
    expect(rejectReason('big.md', 512 * 1024 + 1)).toBe('Larger than 512 KB')
  })
})

describe('idFromFileName', () => {
  it('drops the extension and slugs the rest', () => {
    expect(idFromFileName('Ch 6 notes.md')).toBe('ch-6-notes')
    expect(idFromFileName('inode.v2.markdown')).toBe('inode-v2')
  })
})

describe('resolveIds', () => {
  it('suffixes ids taken by sources or by files above', () => {
    expect(resolveIds([picked('notes.md'), picked('Notes.md'), picked('a.md')], ['notes'])).toEqual(
      ['notes-2', 'notes-3', 'a'],
    )
  })

  it('keeps a typed id and steers suggestions around it', () => {
    expect(resolveIds([picked('x.md', 'notes'), picked('notes.md')], [])).toEqual([
      'notes',
      'notes-2',
    ])
  })

  it('falls back to upload when the name gives nothing', () => {
    expect(resolveIds([picked('___.md')], [])).toEqual(['upload'])
  })
})

describe('formatBytes', () => {
  it('reads like a file size', () => {
    expect(formatBytes(900)).toBe('900 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(40 * 1024)).toBe('40 KB')
  })
})
