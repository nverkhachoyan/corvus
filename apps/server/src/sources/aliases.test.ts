import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { isIndexable } from '../index/indexer.ts'
import { createFolderSource } from './folder.ts'
import { createGitSource } from './git.ts'

// A file is served only under the name list() gives it, so no other spelling or symlink
// can read or write past ignore globs, `.git` or .gitignore.

async function folderWithAliases(): Promise<string> {
  const root = await tempDir('corvus-aliases-')
  await mkdir(join(root, 'docs'))
  await mkdir(join(root, 'private'))
  await mkdir(join(root, '.git'))
  await writeFile(join(root, '.env'), 'TOKEN=secret\n')
  await writeFile(join(root, 'private', 'diary.md'), 'dear diary\n')
  await writeFile(join(root, '.git', 'config'), '[core]\n')
  await writeFile(join(root, 'docs', 'a.md'), 'alpha\n')
  await symlink('../.env', join(root, 'docs', 'env.md'))
  await symlink('../private', join(root, 'docs', 'notes'))
  await symlink('../.git', join(root, 'docs', 'g'))
  return root
}

describe.skipIf(process.platform === 'win32')('source path aliases', () => {
  it('folder source refuses ./ spellings and symlinks that reach ignored or .git files', async () => {
    const root = await folderWithAliases()
    const source = createFolderSource('notes', root, { ignore: ['.env', 'private/**'] })

    expect((await source.list()).map((e) => e.path)).toEqual(['docs/a.md'])
    for (const path of ['./.env', '././.env', './private/diary.md', 'docs//a.md', 'docs/./a.md']) {
      await expect(source.read(path)).rejects.toThrow(/empty or "\." segments/)
    }
    await expect(source.read('./private/diary.md')).rejects.toThrow(
      /write it as private\/diary\.md/,
    )
    for (const path of ['docs/env.md', 'docs/notes/diary.md', 'docs/g/config']) {
      await expect(source.read(path)).rejects.toThrow(/Not part of this source/)
      await expect(source.version(path)).rejects.toThrow(/Not part of this source/)
      expect(await isIndexable(source, path)).toBe(false)
    }
    expect(await source.read('docs/a.md')).toBe('alpha\n')
  })

  it('folder source refuses writes through a symlinked folder', async () => {
    const root = await folderWithAliases()
    const source = createFolderSource(
      'notes',
      root,
      { ignore: ['.env', 'private/**'] },
      { writable: true },
    )

    await expect(
      source.writeFile?.('docs/notes/diary.md', 'gone\n', 'dear diary\n'),
    ).rejects.toThrow(/symlink/)
    await expect(source.writeFile?.('docs/notes/new.md', 'x\n', null)).rejects.toThrow(/symlink/)
    await expect(
      source.writeFile?.('docs/g/config', '[core]\n\tpager = x\n', '[core]\n'),
    ).rejects.toThrow(/symlink/)
    await expect(source.deleteFile?.('docs/notes/diary.md', 'dear diary\n')).rejects.toThrow(
      /symlink/,
    )
    expect(await readFile(join(root, 'private', 'diary.md'), 'utf8')).toBe('dear diary\n')
    expect(await readFile(join(root, '.git', 'config'), 'utf8')).toBe('[core]\n')
  })

  it('git source refuses ./ spellings and symlinks to gitignored files or .git', async () => {
    const repo = await tempDir('corvus-aliases-git-')
    await git(repo, 'init', '-b', 'main')
    await mkdir(join(repo, 'docs'))
    await writeFile(join(repo, '.gitignore'), '.env\n')
    await writeFile(join(repo, '.env'), 'TOKEN=secret\n')
    await writeFile(join(repo, 'docs', 'a.md'), 'alpha\n')
    await writeFile(join(repo, 'drafts.md'), 'draft\n')
    await symlink('../.env', join(repo, 'docs', 'env.md'))
    await symlink('../.git', join(repo, 'docs', 'g'))
    const configBefore = await readFile(join(repo, '.git', 'config'), 'utf8')
    const source = await createGitSource(
      'repo',
      repo,
      { ignore: ['drafts.md'] },
      { writable: true },
    )

    expect((await source.list()).map((e) => e.path)).toEqual(['.gitignore', 'docs/a.md'])
    await expect(source.read('./drafts.md')).rejects.toThrow(/empty or "\." segments/)
    await expect(source.read('./.env')).rejects.toThrow(/empty or "\." segments/)
    for (const path of ['docs/env.md', 'docs/g/config', 'docs/g/HEAD']) {
      await expect(source.read(path)).rejects.toThrow(/Not part of this source/)
      expect(await isIndexable(source, path)).toBe(false)
    }
    await expect(source.latestAdditions?.('docs/env.md')).rejects.toThrow(/Not part of this source/)
    await expect(
      source.writeFile?.('docs/g/config', `${configBefore}[core]\n\tpager = x\n`, configBefore),
    ).rejects.toThrow()
    expect(await readFile(join(repo, '.git', 'config'), 'utf8')).toBe(configBefore)
    expect(await source.read('docs/a.md')).toBe('alpha\n')
  })
})
