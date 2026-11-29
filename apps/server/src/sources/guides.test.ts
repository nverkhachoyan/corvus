import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkGuideFiles, createGuideSource, removeGuide, writeGuide } from './guides.ts'
import { roleFor } from './paths.ts'

const dirs: string[] = []
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'corvus-guides-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('checkGuideFiles', () => {
  it('accepts flat Markdown sections and YAML metadata', () => {
    expect(
      checkGuideFiles([
        { name: 'README.md', text: '# Guide' },
        { name: '01-disk-geometry.md', text: '# Disk' },
        { name: 'guide.yaml', text: 'title: x' },
      ]),
    ).toEqual([])
  })

  it('refuses folders, hidden or odd names, duplicates, binaries and guides with no section', () => {
    expect(checkGuideFiles([{ name: 'guide.yaml', text: '' }])).toEqual([
      'A guide needs at least one Markdown section (.md)',
    ])
    const errors = checkGuideFiles([
      { name: 'a/b.md', text: '' },
      { name: '.hidden.md', text: '' },
      { name: 'notes.txt', text: '' },
      { name: 'x.md', text: 'a\0b' },
      { name: 'x.md', text: '' },
    ])
    expect(errors).toHaveLength(5)
  })
})

describe('writeGuide and removeGuide', () => {
  it('writes the guide whole, reads it in the guide role, and replaces it only when asked', async () => {
    const guides = join(await tempDir(), 'guides')
    const root = await writeGuide(guides, 'ch06', [
      { name: '01-one.md', text: '# One\n' },
      { name: '02-two.md', text: '# Two\n' },
    ])
    expect(root).toBe(join(guides, 'ch06'))

    const source = createGuideSource('ch06', root)
    expect(source.kind).toBe('guide')
    expect((await source.list()).map((e) => e.path)).toEqual(['01-one.md', '02-two.md'])
    expect(roleFor(source.config, '01-one.md')).toBe('guide')

    await expect(writeGuide(guides, 'ch06', [{ name: 'x.md', text: 'x' }])).rejects.toThrow(
      /already exists/,
    )

    await writeGuide(guides, 'ch06', [{ name: '01-one.md', text: '# One, again\n' }], {
      replace: true,
    })
    expect(await readdir(root)).toEqual(['01-one.md'])
    expect(await readFile(join(root, '01-one.md'), 'utf8')).toBe('# One, again\n')
    // No staging or previous folders are left behind.
    expect(await readdir(guides)).toEqual(['ch06'])

    await removeGuide(guides, root)
    expect(existsSync(root)).toBe(false)
  })

  it('writes nothing when the files are invalid', async () => {
    const guides = join(await tempDir(), 'guides')
    await expect(writeGuide(guides, 'ch06', [{ name: 'a/b.md', text: '' }])).rejects.toThrow(
      /Invalid file name/,
    )
    expect(existsSync(join(guides, 'ch06'))).toBe(false)
  })

  it('refuses to write or remove anything not directly under the guides folder', async () => {
    const base = await tempDir()
    const guides = join(base, 'guides')
    const repo = join(base, 'repo')
    await mkdir(repo)
    await writeFile(join(repo, 'keep.md'), 'mine')

    await expect(removeGuide(guides, repo)).rejects.toThrow(/Not a guide folder/)
    await expect(removeGuide(guides, guides)).rejects.toThrow(/Not a guide folder/)
    await expect(writeGuide(guides, '../repo', [{ name: 'x.md', text: 'x' }])).rejects.toThrow(
      /Not a guide folder/,
    )
    expect(await readFile(join(repo, 'keep.md'), 'utf8')).toBe('mine')
  })
})
