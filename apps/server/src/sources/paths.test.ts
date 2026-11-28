import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isIncluded, isProbablyBinary, resolveInside, roleFor } from './paths.ts'
import type { SourceConfig } from './types.ts'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('resolveInside', () => {
  it('resolves valid relative paths inside root', async () => {
    const root = await makeTempDir('corvus-paths-root-')
    await mkdir(join(root, 'sub'), { recursive: true })
    const file = join(root, 'sub', 'hello.c')
    await writeFile(file, 'int main(void) { return 0; }\n')

    const resolved = await resolveInside(root, 'sub/hello.c')
    expect(resolved).toBe(await realpath(file))
  })

  it('allows an internal symlink pointing inside root', async () => {
    const root = await makeTempDir('corvus-paths-internal-')
    const target = join(root, 'real.txt')
    await writeFile(target, 'ok\n')
    await symlink(target, join(root, 'link.txt'))

    const resolved = await resolveInside(root, 'link.txt')
    expect(resolved).toBe(await realpath(target))
  })

  it('rejects .., absolute paths, NUL bytes, empty paths, and root itself', async () => {
    const root = await makeTempDir('corvus-paths-reject-')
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
    const base = await makeTempDir('corvus-paths-escape-')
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
