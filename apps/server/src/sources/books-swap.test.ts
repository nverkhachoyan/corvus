import type * as fs from 'node:fs/promises'
import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { restoreReplacedBook, writeBook } from './books.ts'

const failing = vi.hoisted(() => ({ prefixes: new Set<string>() }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fs>()
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      const name = basename(from)
      const prefix = [...failing.prefixes].find((p) => name.startsWith(p))
      // The first staging rename must still meet the existing book (ENOTEMPTY): fail only the swap.
      const swapping = prefix !== '.staging-' || !(await actual.stat(to).catch(() => null))
      if (prefix && swapping) {
        throw Object.assign(new Error(`EIO: i/o error, rename '${from}'`), { code: 'EIO' })
      }
      return actual.rename(from, to)
    },
  }
})

afterEach(() => failing.prefixes.clear())

const OLD = [
  { path: 'book.yaml', data: 'title: Old\n' },
  { path: 'ch01/01-intro.md', data: '## Intro\n' },
]
const NEW = [{ path: 'book.yaml', data: 'title: New\n' }]

async function hidden(booksDir: string): Promise<string[]> {
  return (await readdir(booksDir)).filter((name) => name.startsWith('.'))
}

describe('writeBook with replace when the swap fails', () => {
  it('puts the old book back and leaves nothing aside', async () => {
    const booksDir = join(await tempDir('corvus-books-swap-'), 'books')
    const root = await writeBook(booksDir, 'b', OLD)
    failing.prefixes.add('.staging-')

    await expect(writeBook(booksDir, 'b', NEW, { replace: true })).rejects.toThrow(/EIO/)

    expect(await readFile(join(root, 'book.yaml'), 'utf8')).toBe('title: Old\n')
    expect(await readFile(join(root, 'ch01', '01-intro.md'), 'utf8')).toBe('## Intro\n')
    expect(await hidden(booksDir)).toEqual([])
  })

  it('keeps the old copy aside when it cannot be put back, for the next start to restore', async () => {
    const booksDir = join(await tempDir('corvus-books-swap-'), 'books')
    const root = await writeBook(booksDir, 'b', OLD)
    failing.prefixes.add('.staging-')
    failing.prefixes.add('.previous-')

    await expect(writeBook(booksDir, 'b', NEW, { replace: true })).rejects.toThrow(
      /Could not swap in the new copy of b \(EIO.*\) or put the old one back; it is kept in \.previous-b-.* and restored when Corvus next starts/,
    )
    const aside = await hidden(booksDir)
    expect(aside).toEqual([expect.stringMatching(/^\.previous-b-/)])

    failing.prefixes.clear()
    expect(await restoreReplacedBook(booksDir, 'b')).toBe(aside[0])
    expect(await readFile(join(root, 'book.yaml'), 'utf8')).toBe('title: Old\n')
    expect(await hidden(booksDir)).toEqual([])
  })
})
