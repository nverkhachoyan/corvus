import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { MAX_COVER_BYTES } from '@corvus/shared/notebooks'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  coverUrl,
  getCover,
  notebookDir,
  notebooksDirFor,
  readCover,
  removeCover,
  removeNotebookDir,
  setCover,
} from './notebook-cover.ts'
import { openMemoryDb } from './store/index.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9])
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
])

describe('notebook-cover', () => {
  it('resolves notebook directories and rejects traversal ids', () => {
    expect(notebooksDirFor('/tmp/corvus-data')).toBe(join(resolve('/tmp/corvus-data'), 'notebooks'))
    expect(notebookDir('/tmp/notebooks', 'os-101')).toBe(join(resolve('/tmp/notebooks'), 'os-101'))
    expect(() => notebookDir('/tmp/notebooks', '../escape')).toThrow(/Invalid notebook id/)
    expect(() => notebookDir('/tmp/notebooks', 'Upper')).toThrow(/Invalid notebook id/)
    expect(() => notebookDir('/tmp/notebooks', '-leading')).toThrow(/Invalid notebook id/)
  })

  it('stores, reads, replaces across formats, and removes covers', async () => {
    const db = openMemoryDb()
    const notebooksDir = join(await tempDir('corvus-cover-'), 'notebooks')

    expect(getCover(db, 'default')).toBeNull()
    expect(coverUrl('default', null)).toBeNull()
    expect(await readCover(db, notebooksDir, 'default')).toBeNull()
    expect(await removeCover(db, notebooksDir, 'default')).toBe(false)

    const pngCover = await setCover(db, notebooksDir, 'default', PNG)
    expect(pngCover.file).toBe('cover.png')
    expect(getCover(db, 'default')).toEqual(pngCover)
    expect(coverUrl('default', pngCover)).toBe(
      `/api/notebooks/default/cover?v=${encodeURIComponent(pngCover.version)}`,
    )
    expect(await readCover(db, notebooksDir, 'default')).toEqual({
      bytes: Buffer.from(PNG),
      mediaType: 'image/png',
    })

    const jpgCover = await setCover(db, notebooksDir, 'default', JPEG)
    expect(jpgCover.file).toBe('cover.jpg')
    expect(jpgCover.version).not.toBe(pngCover.version)
    expect(existsSync(join(notebooksDir, 'default', 'cover.png'))).toBe(false)
    expect(await readCover(db, notebooksDir, 'default')).toEqual({
      bytes: Buffer.from(JPEG),
      mediaType: 'image/jpeg',
    })

    const webpCover = await setCover(db, notebooksDir, 'default', WEBP)
    expect(webpCover.file).toBe('cover.webp')
    expect(existsSync(join(notebooksDir, 'default', 'cover.jpg'))).toBe(false)
    expect(await readCover(db, notebooksDir, 'default')).toEqual({
      bytes: Buffer.from(WEBP),
      mediaType: 'image/webp',
    })

    expect(await removeCover(db, notebooksDir, 'default')).toBe(true)
    expect(getCover(db, 'default')).toBeNull()
    expect(existsSync(join(notebooksDir, 'default', 'cover.webp'))).toBe(false)
    db.close()
  })

  it('rejects empty, oversized, and non-image uploads', async () => {
    const db = openMemoryDb()
    const notebooksDir = join(await tempDir('corvus-cover-err-'), 'notebooks')

    await expect(setCover(db, notebooksDir, 'default', new Uint8Array())).rejects.toThrow(/empty/i)
    const big = new Uint8Array(MAX_COVER_BYTES + 1)
    big.set(PNG)
    await expect(setCover(db, notebooksDir, 'default', big)).rejects.toThrow(/at most 5 MB/)
    await expect(
      setCover(db, notebooksDir, 'default', new TextEncoder().encode('not an image')),
    ).rejects.toThrow(/PNG, JPEG or WebP/)
    db.close()
  })

  it('returns null when the cover file went missing on disk or row has invalid filename', async () => {
    const db = openMemoryDb()
    const notebooksDir = join(await tempDir('corvus-cover-missing-'), 'notebooks')

    await setCover(db, notebooksDir, 'default', PNG)
    await rm(join(notebooksDir, 'default', 'cover.png'))
    expect(await readCover(db, notebooksDir, 'default')).toBeNull()

    db.prepare('UPDATE notebooks SET cover_file = ?, cover_version = ? WHERE id = ?').run(
      '../evil.png',
      'v1',
      'default',
    )
    expect(getCover(db, 'default')).toBeNull()
    db.close()
  })

  it('removes the notebook directory recursively', async () => {
    const db = openMemoryDb()
    const notebooksDir = join(await tempDir('corvus-cover-rm-'), 'notebooks')

    await setCover(db, notebooksDir, 'default', PNG)
    expect(existsSync(join(notebooksDir, 'default'))).toBe(true)
    await removeNotebookDir(notebooksDir, 'default')
    expect(existsSync(join(notebooksDir, 'default'))).toBe(false)
    db.close()
  })
})
