import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  editTempName,
  hasSkippedSegment,
  isGitDirName,
  isIncluded,
  isProbablyBinary,
  resolveInside,
  roleFor,
} from './paths.ts'
import type { SourceConfig } from './types.ts'

describe('resolveInside', () => {
  it('resolves valid relative paths inside root', async () => {
    const root = await tempDir('corvus-paths-root-')
    await mkdir(join(root, 'sub'), { recursive: true })
    const file = join(root, 'sub', 'hello.c')
    await writeFile(file, 'int main(void) { return 0; }\n')

    const resolved = await resolveInside(root, 'sub/hello.c')
    expect(resolved).toBe(await realpath(file))
  })

  it('refuses a symlink even when it points inside root, as list() never shows one', async () => {
    const root = await tempDir('corvus-paths-internal-')
    await mkdir(join(root, 'dir'))
    await writeFile(join(root, 'real.txt'), 'ok\n')
    await writeFile(join(root, 'dir', 'x.txt'), 'ok\n')
    await symlink(join(root, 'real.txt'), join(root, 'link.txt'))
    await symlink(join(root, 'dir'), join(root, 'linked-dir'))

    await expect(resolveInside(root, 'link.txt')).rejects.toThrow(/Not part of this source/)
    await expect(resolveInside(root, 'linked-dir/x.txt')).rejects.toThrow(/Not part of this source/)
    await expect(resolveInside(root, 'link.txt')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('refuses spellings globs would not match: ./, // and trailing slashes', async () => {
    const root = await tempDir('corvus-paths-spelling-')
    await mkdir(join(root, 'sub'))
    await writeFile(join(root, 'sub', 'ok.txt'), 'ok\n')

    for (const path of ['./sub/ok.txt', 'sub/./ok.txt', 'sub//ok.txt', 'sub/', './']) {
      await expect(resolveInside(root, path)).rejects.toThrow(/empty or "\." segments/)
    }
    await expect(resolveInside(root, './sub/ok.txt')).rejects.toThrow(/write it as sub\/ok\.txt/)
  })

  it('rejects .., absolute paths, NUL bytes, empty paths, and root itself', async () => {
    const root = await tempDir('corvus-paths-reject-')
    await writeFile(join(root, 'ok.txt'), 'ok\n')

    await expect(resolveInside(root, '')).rejects.toThrow(/empty/i)
    await expect(resolveInside(root, '/etc/passwd')).rejects.toThrow(/relative/i)
    await expect(resolveInside(root, '../secret')).rejects.toThrow(/\.\./)
    await expect(resolveInside(root, 'sub/../ok.txt')).rejects.toThrow(/\.\./)
    await expect(resolveInside(root, 'ok.txt\0.png')).rejects.toThrow(/NUL/i)
    await expect(resolveInside(`${root}\0`, 'ok.txt')).rejects.toThrow(/NUL/i)
    await expect(resolveInside(root, '.')).rejects.toThrow(/outside/i)
  })

  it('rejects symlinks pointing outside root (including sibling prefix dirs)', async () => {
    const base = await tempDir('corvus-paths-escape-')
    const root = join(base, 'repo')
    const sibling = join(base, 'repo-evil')
    await mkdir(root, { recursive: true })
    await mkdir(sibling, { recursive: true })

    const outsideFile = join(sibling, 'secret.txt')
    await writeFile(outsideFile, 'top secret\n')

    await symlink(outsideFile, join(root, 'escape-file.txt'))
    await symlink(sibling, join(root, 'escape-dir'))

    await expect(resolveInside(root, 'escape-file.txt')).rejects.toThrow(/outside/i)
    await expect(resolveInside(root, 'escape-dir/secret.txt')).rejects.toThrow(/outside/i)
  })
})

describe('roleFor', () => {
  it('uses first-match-wins and falls back to work', () => {
    const config: SourceConfig = {
      roles: [
        { glob: 'docs/progress.md', role: 'progress' },
        { glob: 'docs/**/*.md', role: 'reference' },
        { glob: '**/*.md', role: 'progress' },
      ],
    }

    expect(roleFor(config, 'docs/progress.md')).toBe('progress')
    expect(roleFor(config, 'docs/ch1/notes.md')).toBe('reference')
    expect(roleFor(config, 'README.md')).toBe('progress')
    expect(roleFor(config, 'src/main.c')).toBe('work')
    expect(roleFor({}, 'anything.txt')).toBe('work')
  })
})

describe('isIncluded', () => {
  it('defaults to everything and applies ignore after include', () => {
    expect(isIncluded({}, 'a/b.txt')).toBe(true)

    const config: SourceConfig = {
      include: ['**/*.c', '**/*.md'],
      ignore: ['vendor/**', '**/generated.c'],
    }

    expect(isIncluded(config, 'src/main.c')).toBe(true)
    expect(isIncluded(config, 'README.md')).toBe(true)
    expect(isIncluded(config, 'src/main.h')).toBe(false)
    expect(isIncluded(config, 'vendor/lib.c')).toBe(false)
    expect(isIncluded(config, 'src/generated.c')).toBe(false)
  })
})

describe('isProbablyBinary', () => {
  it('detects NUL bytes only within the first 8000 bytes', () => {
    expect(isProbablyBinary(Buffer.alloc(0))).toBe(false)
    expect(isProbablyBinary(Buffer.from('hello world\n', 'utf8'))).toBe(false)
    expect(isProbablyBinary(Buffer.from([0x61, 0x00, 0x62]))).toBe(true)

    const nulAt7999 = Buffer.alloc(9000, 0x61)
    nulAt7999[7999] = 0
    expect(isProbablyBinary(nulAt7999)).toBe(true)

    const nulAt8000 = Buffer.alloc(9000, 0x61)
    nulAt8000[8000] = 0
    expect(isProbablyBinary(nulAt8000)).toBe(false)
  })
})

describe('isGitDirName', () => {
  it('matches every spelling of .git that some filesystem opens as the .git folder', () => {
    for (const name of [
      '.git',
      '.GIT',
      '.Git',
      '.git.',
      '.git..',
      '.git ',
      '.git . ',
      '.git::$INDEX_ALLOCATION',
      '.git:stream',
      'git~1',
      'GIT~1',
      '.g\u200cit',
      '\ufeff.git',
      '.gi\u206at',
    ]) {
      expect(isGitDirName(name), JSON.stringify(name)).toBe(true)
    }
  })

  it('leaves other names alone', () => {
    for (const name of [
      '.gitignore',
      '.github',
      'git',
      '.gitmodules',
      'my.git',
      'git~2',
      '.g it',
    ]) {
      expect(isGitDirName(name), name).toBe(false)
    }
  })

  it('skips paths that pass through a .git look-alike', () => {
    expect(hasSkippedSegment('.GIT/config')).toBe(true)
    expect(hasSkippedSegment('sub/.git./hooks/pre-commit')).toBe(true)
    expect(hasSkippedSegment('node_modules/pkg/index.js')).toBe(true)
    expect(hasSkippedSegment('docs/.github/notes.md')).toBe(false)
  })

  it("skips an agent edit's temp file by name, and only that name", () => {
    expect(hasSkippedSegment(editTempName())).toBe(true)
    expect(hasSkippedSegment(`ch05/${editTempName()}`)).toBe(true)
    expect(hasSkippedSegment('ch05/.corvus-notes.tmp')).toBe(false)
    expect(hasSkippedSegment('.corvus-0123456789ab.tmp/notes.md')).toBe(false)
  })
})
