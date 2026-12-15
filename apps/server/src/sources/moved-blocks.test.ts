import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { checkCitations } from '../artifacts/citations.ts'
import { createBookSource } from './books.ts'
import { createFolderSource } from './folder.ts'
import { parseRef, resolveBlock } from './refs.ts'
import type { Source } from './types.ts'

const para = (id: string, text: string) => `<!-- b:${id} -->\n${text}\n`

async function bookDir(files: Record<string, string>): Promise<string> {
  const root = await tempDir('corvus-moved-')
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

const RESPLIT = {
  'ch01/00-front.md': para('a00001', '# Chapter one'),
  'ch01/01-opening.md': `${para('a00002', '## Opening')}\n${para('a00003', 'Moved here.')}`,
  'ch01/02-disks.md': `${para('a00004', '## Disks')}\n${para('a00005', 'Platters spin.')}`,
  'ch02/00-front.md': para('a00006', '# Chapter two'),
  'ch02/01-later.md': `${para('a00007', '## Later')}\n${para('a00008', 'Same id elsewhere.')}`,
}

async function book(): Promise<Source> {
  return createBookSource('bk', await bookDir(RESPLIT))
}

describe('resolveBlock in a book whose sections were renamed or re-split', () => {
  it('follows a block from a section file that no longer exists', async () => {
    const ref = await resolveBlock(await book(), parseRef('bk:ch01/01-disks.md#ba00005'))
    expect(ref).toEqual({
      sourceId: 'bk',
      path: 'ch01/02-disks.md',
      block: 'ba00005',
      range: { start: 5, end: 5 },
    })
  })

  it('follows a block out of a file that still exists but no longer holds it', async () => {
    const ref = await resolveBlock(await book(), parseRef('bk:ch01/02-disks.md#ba00003'))
    expect(ref.path).toBe('ch01/01-opening.md')
  })

  it('looks in the cited chapter before the rest of the book', async () => {
    const root = await bookDir({
      ...RESPLIT,
      'ch02/01-later.md': `${para('a00007', '## Later')}\n${para('a00005', 'Copy.')}`,
    })
    const ref = await resolveBlock(createBookSource('bk', root), parseRef('bk:ch01/x.md#ba00005'))
    expect(ref.path).toBe('ch01/02-disks.md')
    const other = await resolveBlock(createBookSource('bk', root), parseRef('bk:ch02/x.md#ba00005'))
    expect(other.path).toBe('ch02/01-later.md')
  })

  it('still refuses a block the book no longer has', async () => {
    const source = await book()
    await expect(
      resolveBlock(source, parseRef('bk:ch01/01-disks.md#bffffff')),
    ).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(resolveBlock(source, parseRef('bk:ch01/02-disks.md#bffffff'))).rejects.toThrow(
      'ch01/02-disks.md has no block bffffff',
    )
  })

  it('leaves folder sources alone', async () => {
    const source = createFolderSource('notes', await bookDir(RESPLIT))
    await expect(resolveBlock(source, parseRef('notes:ch01/02-disks.md#ba00003'))).rejects.toThrow(
      'has no block',
    )
  })
})

describe('checkCitations with a moved block', () => {
  it('rewrites the cite to the file holding the block and records that file only', async () => {
    const source = await book()
    const input = 'bk:ch01/01-disks.md#ba00005'
    const check = await checkCitations([input, 'bk:ch01/02-disks.md#L1'], async () => source)
    expect(check.errors).toEqual([])
    expect(check.normalized.get(input)).toBe('bk:ch01/02-disks.md#ba00005')
    expect(check.provenance.map((p) => p.path)).toEqual(['ch01/02-disks.md'])
  })

  it('reports a block the book no longer has', async () => {
    const source = await book()
    const check = await checkCitations(['bk:ch01/01-disks.md#bffffff'], async () => source)
    expect(check.errors).toEqual(['bk:ch01/01-disks.md#bffffff: file not found'])
    expect(check.normalized.size).toBe(0)
    expect(check.provenance).toEqual([])
  })
})
