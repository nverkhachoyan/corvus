import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { checkUpload, createFileSource, removeUpload, writeUpload } from './uploads.ts'

describe('checkUpload', () => {
  it('accepts Markdown file names', () => {
    expect(checkUpload('notes.md', '# hi')).toEqual({ ok: true, name: 'notes.md' })
    expect(checkUpload('Ch 6.MARKDOWN', '')).toEqual({ ok: true, name: 'Ch 6.MARKDOWN' })
    expect(checkUpload('page.mdx', 'x').ok).toBe(true)
  })

  it('refuses folders, hidden names, other kinds, binaries and big files', () => {
    expect(checkUpload('../x.md', '').ok).toBe(false)
    expect(checkUpload('a/b.md', '').ok).toBe(false)
    expect(checkUpload('a\\b.md', '').ok).toBe(false)
    expect(checkUpload('.hidden.md', '').ok).toBe(false)
    expect(checkUpload('notes.txt', '').ok).toBe(false)
    expect(checkUpload('notes.md', 'a\0b').ok).toBe(false)
    expect(checkUpload('notes.md', 'x'.repeat(512 * 1024 + 1)).ok).toBe(false)
  })
})

describe('writeUpload and removeUpload', () => {
  it('writes the copy in its own folder and reads it as a one-file source', async () => {
    const uploads = join(await tempDir('corvus-uploads-'), 'uploads')
    const root = await writeUpload(uploads, 'notes', 'notes.md', '# Notes\n')
    expect(root).toBe(join(uploads, 'notes'))
    expect(await readFile(join(root, 'notes.md'), 'utf8')).toBe('# Notes\n')

    const source = createFileSource('notes', root)
    expect(source.kind).toBe('file')
    expect(await source.list()).toEqual([{ path: 'notes.md', size: 8 }])

    await removeUpload(uploads, root)
    expect(existsSync(root)).toBe(false)
    expect(await readdir(uploads)).toEqual([])
    await removeUpload(uploads, root)
  })

  it('replaces a folder an unfinished add or delete left behind', async () => {
    const uploads = join(await tempDir('corvus-uploads-'), 'uploads')
    await mkdir(join(uploads, 'notes'), { recursive: true })
    await writeFile(join(uploads, 'notes', 'old.md'), 'left over')

    const root = await writeUpload(uploads, 'notes', 'new.md', '# New\n')
    expect(await readdir(root)).toEqual(['new.md'])
    expect(await readdir(uploads)).toEqual(['notes'])
  })

  it('refuses to remove anything not directly under the uploads folder', async () => {
    const base = await tempDir('corvus-uploads-')
    const uploads = join(base, 'uploads')
    const repo = join(base, 'repo')
    await mkdir(join(uploads, 'notes', 'deep'), { recursive: true })
    await mkdir(repo)
    await writeFile(join(repo, 'keep.md'), 'mine')

    await expect(removeUpload(uploads, repo)).rejects.toThrow(/Not an upload folder/)
    await expect(removeUpload(uploads, uploads)).rejects.toThrow(/Not an upload folder/)
    await expect(removeUpload(uploads, join(uploads, 'notes', 'deep'))).rejects.toThrow()
    await expect(
      removeUpload(uploads, join(uploads, 'notes', '..', '..', 'repo')),
    ).rejects.toThrow()
    expect(existsSync(join(repo, 'keep.md'))).toBe(true)
  })
})
