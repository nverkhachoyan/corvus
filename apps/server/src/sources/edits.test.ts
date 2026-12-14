import { chmod, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { removeInside, writeInside } from './edits.ts'
import { createFolderSource } from './folder.ts'
import { createGitSource } from './git.ts'

const MAX = 1024

describe('writeInside', () => {
  it('creates a file and its folders, and overwrites keeping the mode', async () => {
    const root = await tempDir('corvus-edits-')
    await writeInside(root, 'a/b/new.c', 'int x;\n', MAX)
    expect(await readFile(join(root, 'a/b/new.c'), 'utf8')).toBe('int x;\n')

    await writeFile(join(root, 'run.sh'), 'echo hi\n')
    await chmod(join(root, 'run.sh'), 0o755)
    await writeInside(root, 'run.sh', 'echo bye\n', MAX)
    expect(await readFile(join(root, 'run.sh'), 'utf8')).toBe('echo bye\n')
    expect((await stat(join(root, 'run.sh'))).mode & 0o777).toBe(0o755)
  })

  it('refuses unsafe paths, symlinks, binary and oversized content', async () => {
    const root = await tempDir('corvus-edits-')
    const outside = await tempDir('corvus-edits-out-')
    await symlink(outside, join(root, 'out'))
    await writeFile(join(outside, 'f.txt'), 'x\n')
    await symlink(join(outside, 'f.txt'), join(root, 'link.txt'))
    await mkdir(join(root, 'dir'))

    for (const bad of ['../x', '/etc/x', 'a/./b', 'a//b', '.git/config', 'node_modules/x.js', '']) {
      await expect(writeInside(root, bad, 'x', MAX)).rejects.toThrow()
    }
    await expect(writeInside(root, 'out/new.txt', 'x', MAX)).rejects.toThrow(/outside/)
    await expect(writeInside(root, 'link.txt', 'x', MAX)).rejects.toThrow(/symlink/)
    await expect(writeInside(root, 'dir', 'x', MAX)).rejects.toThrow(/regular file/)
    await expect(writeInside(root, 'bin', 'a\0b', MAX)).rejects.toThrow(/binary/)
    await expect(writeInside(root, 'big', 'x'.repeat(MAX + 1), MAX)).rejects.toThrow(/maxFileBytes/)
    expect(await readFile(join(outside, 'f.txt'), 'utf8')).toBe('x\n')
  })

  it('refuses to rewrite a file that is not UTF-8, leaving its bytes alone', async () => {
    const root = await tempDir('corvus-edits-')
    const latin1 = Buffer.from('caf\xe9 au lait\nline two\n', 'latin1')
    await writeFile(join(root, 'notes.txt'), latin1)
    await expect(
      writeInside(root, 'notes.txt', 'caf\uFFFD au lait\nline 2\n', MAX),
    ).rejects.toThrow(/isn't UTF-8.*Latin-1/)
    expect(await readFile(join(root, 'notes.txt'))).toEqual(latin1)

    const bom = '\uFEFFcafé\n'
    await writeFile(join(root, 'bom.txt'), bom)
    await writeInside(root, 'bom.txt', '\uFEFFcafé crème\n', MAX)
    expect(await readFile(join(root, 'bom.txt'), 'utf8')).toBe('\uFEFFcafé crème\n')
  })

  it('removes a file and the folders it leaves empty', async () => {
    const root = await tempDir('corvus-edits-')
    await writeInside(root, 'a/b/c.txt', 'x\n', MAX)
    await writeInside(root, 'a/keep.txt', 'x\n', MAX)
    await removeInside(root, 'a/b/c.txt')
    await expect(stat(join(root, 'a/b'))).rejects.toThrow()
    expect((await stat(join(root, 'a/keep.txt'))).isFile()).toBe(true)
  })
})

describe('editable sources', () => {
  it('a folder source writes only when writable and only listed paths', async () => {
    const root = await tempDir('corvus-edits-folder-')
    expect(createFolderSource('notes', root).writeFile).toBeUndefined()

    const source = createFolderSource('notes', root, { ignore: ['secret/**'] }, { writable: true })
    await source.writeFile?.('todo.md', '- one\n')
    expect(await source.read('todo.md')).toBe('- one\n')
    await expect(source.writeFile?.('secret/x.md', 'x')).rejects.toThrow(/not editable/)
    await source.deleteFile?.('todo.md')
    await expect(source.read('todo.md')).rejects.toThrow()
  })

  it('a git source refuses ignored paths', async () => {
    const repo = await tempDir('corvus-edits-git-')
    await git(repo, 'init')
    await writeFile(join(repo, '.gitignore'), 'build/\n')
    await commitAll(repo, 'initial')

    expect((await createGitSource('sys', repo)).writeFile).toBeUndefined()
    const source = await createGitSource('sys', repo, {}, { writable: true })
    await source.writeFile?.('src/main.c', 'int main(void) { return 0; }\n')
    expect(await source.read('src/main.c')).toContain('main')
    await expect(source.writeFile?.('build/out.c', 'x')).rejects.toThrow(/Ignored/)
  })
})
