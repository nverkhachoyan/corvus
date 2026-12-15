import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { addSource, getSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import { applyManifest, readManifest } from './manifest.ts'
import { roleFor } from './paths.ts'

async function folderWith(manifest: string | null, name = '.corvus.yml'): Promise<string> {
  const dir = await tempDir('corvus-manifest-')
  if (manifest !== null) writeFileSync(join(dir, name), manifest)
  return dir
}

describe('readManifest', () => {
  it('reads ignore globs and roles, keeping the order roles are written in', async () => {
    const dir = await folderWith(
      'ignore:\n  - build/**\n  - "*.log"\nroles:\n  "1/**": progress\n  docs/**: reference\n',
    )
    expect(await readManifest(dir)).toEqual({
      path: '.corvus.yml',
      error: null,
      rules: {
        ignore: ['build/**', '*.log'],
        roles: [
          { glob: '1/**', role: 'progress' },
          { glob: 'docs/**', role: 'reference' },
        ],
      },
    })
  })

  it('takes roles as a list of glob and role, a single ignore glob, and .corvus.yaml', async () => {
    const dir = await folderWith(
      'ignore: out/**\nroles:\n  - glob: notes/**\n    role: progress\n',
      '.corvus.yaml',
    )
    expect((await readManifest(dir))?.rules).toEqual({
      ignore: ['out/**'],
      roles: [{ glob: 'notes/**', role: 'progress' }],
    })
  })

  it('is null without a manifest, and empty for an empty file', async () => {
    expect(await readManifest(await folderWith(null))).toBeNull()
    expect((await readManifest(await folderWith('')))?.rules).toEqual({ ignore: [], roles: [] })
  })

  it.each([
    ['roles:\n  docs/**: textbook\n', /unknown role "textbook"/],
    ['ignores:\n  - build/**\n', /unknown key "ignores"/],
    ['ignore: [build/**\n', /was ignored/],
    ['- just\n- a list\n', /expected a mapping/],
    ['ignore:\n  - 3\n', /isn't a non-empty string/],
    ['roles:\n  - glob: a/**\n', /needs glob and role/],
  ])('reports %j and adds no rules', async (text, error) => {
    const manifest = await readManifest(await folderWith(text))
    expect(manifest?.rules).toBeNull()
    expect(manifest?.error).toMatch(error)
    expect(manifest?.error).toMatch(/^\.corvus\.yml was ignored: /)
  })

  it('ignores a manifest that is a symlink or a folder', async () => {
    const outside = await folderWith('ignore: ["**"]\n')
    const dir = await folderWith(null)
    symlinkSync(join(outside, '.corvus.yml'), join(dir, '.corvus.yml'))
    expect((await readManifest(dir))?.error).toMatch(/not a regular file/)
    const folder = await folderWith(null)
    mkdirSync(join(folder, '.corvus.yml'))
    expect((await readManifest(folder))?.error).toMatch(/not a regular file/)
  })
})

describe('applyManifest', () => {
  it("adds ignores and appends roles after the source's own, so its own rules win", () => {
    const config = applyManifest(
      { ignore: ['tmp/**'], roles: [{ glob: 'docs/**', role: 'work' }], readOnly: true },
      {
        path: '.corvus.yml',
        error: null,
        rules: { ignore: ['build/**'], roles: [{ glob: 'docs/**', role: 'reference' }] },
      },
    )
    expect(config).toEqual({
      ignore: ['tmp/**', 'build/**'],
      roles: [
        { glob: 'docs/**', role: 'work' },
        { glob: 'docs/**', role: 'reference' },
      ],
      readOnly: true,
    })
    expect(roleFor(config, 'docs/a.md')).toBe('work')
  })

  it('leaves the config alone without usable rules', () => {
    const config = { ignore: ['tmp/**'] }
    expect(applyManifest(config, null)).toBe(config)
    expect(applyManifest(config, { path: '.corvus.yml', rules: null, error: 'bad' })).toBe(config)
  })
})

describe('a folder source with a manifest', () => {
  it('lists and roles files by it, keeps the manifest itself listed, and stores only its own config', async () => {
    const dir = await folderWith('ignore: [build/**]\nroles:\n  notes/**: progress\n')
    mkdirSync(join(dir, 'build'))
    mkdirSync(join(dir, 'notes'))
    writeFileSync(join(dir, 'build', 'out.md'), 'built\n')
    writeFileSync(join(dir, 'notes', 'day1.md'), 'notes\n')
    writeFileSync(join(dir, 'a.md'), 'a\n')
    const db = openMemoryDb()
    await addSource(db, { notebookId: 'default', id: 'study', kind: 'folder', rootPath: dir })

    const source = await loadSource(db, 'study')
    expect((await source.list()).map((e) => e.path).sort()).toEqual([
      '.corvus.yml',
      'a.md',
      'notes/day1.md',
    ])
    await expect(source.read('build/out.md')).rejects.toThrow()
    expect(roleFor(source.config, 'notes/day1.md')).toBe('progress')
    expect(getSource(db, 'study')?.config).toEqual({})
  })

  it('still opens with a broken manifest, using only its own config', async () => {
    const dir = await folderWith('roles: {a: nope}\n')
    writeFileSync(join(dir, 'a.md'), 'a\n')
    const db = openMemoryDb()
    await addSource(db, { notebookId: 'default', id: 'study', kind: 'folder', rootPath: dir })
    const source = await loadSource(db, 'study')
    expect(source.config).toEqual({})
    expect((await source.list()).map((e) => e.path).sort()).toEqual(['.corvus.yml', 'a.md'])
  })
})
