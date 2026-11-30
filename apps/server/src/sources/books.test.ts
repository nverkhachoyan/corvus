import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkBookFiles, createBookSource, removeBook, writeBook } from './books.ts'
import { roleFor } from './paths.ts'

const dirs: string[] = []
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'corvus-books-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

const FILES = [
  { path: 'book.yaml', data: 'title: x\n' },
  { path: 'original/06-files.md', data: '# Files\n' },
  { path: 'ch06/00-front.md', data: '# Files\n' },
  { path: 'ch06/01-disks.md', data: '## Disks\n' },
  { path: 'assets/ch06/figure-6-1.png', data: new Uint8Array([0x89, 0, 1]) },
]

describe('checkBookFiles', () => {
  it('accepts nested book paths and figures as bytes', () => {
    expect(checkBookFiles(FILES)).toEqual([])
  })

  it('refuses escapes, hidden or odd paths, duplicates and a book without book.yaml', () => {
    expect(
      checkBookFiles([
        { path: '../x.md', data: '' },
        { path: 'ch06/.hidden.md', data: '' },
        { path: '/abs.md', data: '' },
        { path: 'a.md', data: 'a\0b' },
        { path: 'a.md', data: '' },
      ]),
    ).toEqual([
      'A book needs a book.yaml',
      'Invalid file path: ../x.md',
      'Invalid file path: ch06/.hidden.md',
      'Invalid file path: /abs.md',
      'a.md looks like a binary file',
      'Duplicate file: a.md',
    ])
  })
})

describe('writeBook and removeBook', () => {
  it('writes a whole book, refuses to overwrite it, swaps it in with replace', async () => {
    const booksDir = join(await tempDir(), 'books')
    const root = await writeBook(booksDir, 'b', FILES)
    expect(await readFile(join(root, 'ch06', '01-disks.md'), 'utf8')).toBe('## Disks\n')
    expect([...(await readFile(join(root, 'assets', 'ch06', 'figure-6-1.png')))]).toEqual([
      0x89, 0, 1,
    ])
    await expect(writeBook(booksDir, 'b', FILES)).rejects.toThrow(/already exists/)
    await writeBook(booksDir, 'b', [{ path: 'book.yaml', data: 'title: y\n' }], { replace: true })
    expect(await readdir(root)).toEqual(['book.yaml'])
    expect((await readdir(booksDir)).filter((n) => n.startsWith('.'))).toEqual([])

    await expect(removeBook(booksDir, join(booksDir, '..'))).rejects.toThrow(/Not a book folder/)
    await removeBook(booksDir, root)
    expect(existsSync(root)).toBe(false)
  })
})

describe('createBookSource', () => {
  it('lists only the reading copy, all of it reference', async () => {
    const root = await writeBook(join(await tempDir(), 'books'), 'b', FILES)
    const source = createBookSource('b', root)
    expect(source.kind).toBe('book')
    expect((await source.list()).map((e) => e.path)).toEqual([
      'ch06/00-front.md',
      'ch06/01-disks.md',
    ])
    expect(roleFor(source.config, 'ch06/01-disks.md')).toBe('reference')
    expect(await source.read('book.yaml')).toBe('title: x\n')
  })
})
