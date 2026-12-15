import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createFolderSource } from './folder.ts'

describe('createFolderSource', () => {
  it('lists files with ignore globs, size limit, binary, symlink, .git, and node_modules filtering', async () => {
    const root = await tempDir('corvus-folder-list-')
    await mkdir(join(root, 'sub'), { recursive: true })
    await mkdir(join(root, '.git'), { recursive: true })
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(join(root, 'ignored'), { recursive: true })

    await writeFile(join(root, 'b.md'), 'beta\n')
    await writeFile(join(root, 'sub', 'a.md'), 'alpha\n')
    await writeFile(join(root, 'exact.txt'), '1234567890') // 10 bytes == limit
    await writeFile(join(root, 'too-big.txt'), '12345678901') // 11 bytes > limit
    await writeFile(join(root, 'bin.dat'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00]))
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'export {}\n')
    await writeFile(join(root, 'ignored', 'skip.md'), 'skip\n')
    await symlink(join(root, 'b.md'), join(root, 'link.md'))

    const source = createFolderSource('notes', root, {
      ignore: ['ignored/**'],
      maxFileBytes: 10,
    })

    expect(source.kind).toBe('folder')
    expect(source.id).toBe('notes')

    const entries = await source.list()
    expect(entries).toEqual([
      { path: 'b.md', size: 5 },
      { path: 'exact.txt', size: 10 },
      { path: 'sub/a.md', size: 6 },
    ])
  })

  it('reads full files and line ranges, clamping end and rejecting out-of-bounds start', async () => {
    const root = await tempDir('corvus-folder-read-')
    await writeFile(join(root, 'lines.txt'), 'one\ntwo\nthree\nfour\n')
    await writeFile(join(root, 'no-eol.txt'), 'alpha\nbeta')
    await writeFile(join(root, 'empty.txt'), '')
    await writeFile(join(root, 'big.txt'), 'x'.repeat(20))
    await writeFile(join(root, 'bin.dat'), Buffer.from([1, 2, 0, 3]))

    const source = createFolderSource('notes', root, { maxFileBytes: 19 })

    expect(await source.read('lines.txt')).toBe('one\ntwo\nthree\nfour\n')
    expect(await source.read('lines.txt', { start: 2, end: 3 })).toBe('two\nthree')
    expect(await source.read('lines.txt', { start: 3, end: 3 })).toBe('three')
    expect(await source.read('lines.txt', { start: 3, end: 99 })).toBe('three\nfour')
    expect(await source.read('no-eol.txt', { start: 1, end: 2 })).toBe('alpha\nbeta')
    expect(await source.read('empty.txt')).toBe('')

    await expect(source.read('lines.txt', { start: 5, end: 6 })).rejects.toThrow(/beyond end/)
    await expect(source.read('empty.txt', { start: 1, end: 1 })).rejects.toThrow(/beyond end/)
    await expect(source.read('big.txt')).rejects.toThrow(/maxFileBytes/)
    await expect(source.read('bin.dat')).rejects.toThrow(/binary/i)
    await expect(source.read('../outside.txt')).rejects.toThrow(/\.\./)
  })

  it('computes sha256 version that changes when file content changes', async () => {
    const root = await tempDir('corvus-folder-ver-')
    const file = join(root, 'note.md')
    await writeFile(file, 'v1\n')

    const source = createFolderSource('notes', root)
    const v1 = await source.version('note.md')
    expect(v1).toMatch(/^sha256:[0-9a-f]{64}$/)

    await writeFile(file, 'v2\n')
    const v2 = await source.version('note.md')
    expect(v2).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(v2).not.toBe(v1)
  })

  it('refuses to read or version files that list() leaves out: .git, node_modules, include and ignore globs', async () => {
    const root = await tempDir('corvus-folder-unlisted-')
    await mkdir(join(root, '.git'), { recursive: true })
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(join(root, 'private'), { recursive: true })
    await writeFile(join(root, '.git', 'config'), '[core]\n')
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'export {}\n')
    await writeFile(join(root, 'private', 'secret.md'), 'secret\n')
    await writeFile(join(root, 'notes.md'), 'notes\n')
    await writeFile(join(root, 'data.csv'), 'a,b\n')

    const source = createFolderSource('f', root, { include: ['**/*.md'], ignore: ['private/**'] })
    for (const path of [
      '.git/config',
      'node_modules/pkg/index.js',
      'private/secret.md',
      'data.csv',
    ]) {
      await expect(source.read(path)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(source.version(path)).rejects.toMatchObject({ code: 'ENOENT' })
    }
    expect(await source.read('notes.md')).toBe('notes\n')
  })

  it("leaves out a crashed edit's .corvus-*.tmp file: not listed, read, edited or deleted", async () => {
    const root = await tempDir('corvus-folder-edit-temp-')
    await mkdir(join(root, 'ch05'), { recursive: true })
    await writeFile(join(root, 'ch05', 'notes.md'), 'notes\n')
    await writeFile(join(root, 'ch05', '.corvus-0123456789ab.tmp'), 'half-written notes\n')
    await writeFile(join(root, '.corvus-notes.tmp'), 'not one of ours\n')

    const source = createFolderSource('f', root, {}, { writable: true })
    expect((await source.list()).map((e) => e.path)).toEqual(['.corvus-notes.tmp', 'ch05/notes.md'])
    const temp = 'ch05/.corvus-0123456789ab.tmp'
    await expect(source.read(temp)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(source.writeFile?.(temp, 'x\n', 'half-written notes\n')).rejects.toThrow(
      /not editable/,
    )
    await expect(source.deleteFile?.(temp, 'half-written notes\n')).rejects.toThrow(/not editable/)

    expect(await source.writeFile?.('ch05/notes.md', 'notes, edited\n', 'notes\n')).toMatch(
      /^sha256:/,
    )
    expect((await source.list()).map((e) => e.path)).toEqual(['.corvus-notes.tmp', 'ch05/notes.md'])
  })

  it('neither reads nor writes through a .git look-alike such as .GIT on a case-insensitive disk', async () => {
    const root = await tempDir('corvus-folder-dotgit-')
    await mkdir(join(root, '.GIT'), { recursive: true })
    await writeFile(join(root, '.GIT', 'config'), '[remote "origin"]\n')
    await writeFile(join(root, 'notes.md'), 'notes\n')
    const source = createFolderSource('notes', root, {}, { writable: true })

    expect(await source.list()).toEqual([{ path: 'notes.md', size: 6 }])
    await expect(source.read('.GIT/config')).rejects.toThrow(/Not part of this source/)
    await expect(
      source.writeFile?.('.GIT/config', '[core]\n\tfsmonitor = evil\n', '[remote "origin"]\n'),
    ).rejects.toThrow(/not editable/)
    await expect(source.writeFile?.('git~1/hooks/pre-commit', '#!/bin/sh\n', null)).rejects.toThrow(
      /not editable/,
    )
  })
})
