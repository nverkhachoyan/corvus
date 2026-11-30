import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDigest } from './agent/digest.ts'
import { corvusTools, createToolContext } from './agent/tools.ts'
import { createThread, getThread, listThreads } from './chat/threads.ts'
import { listArtifacts, saveGenerated } from './generators/index.ts'
import { indexSource } from './index/indexer.ts'
import { search } from './index/search.ts'
import {
  createNotebook,
  DEFAULT_NOTEBOOK_ID,
  deleteNotebook,
  getNotebook,
  listNotebooks,
  renameNotebook,
  slugify,
} from './notebooks.ts'
import { addSource, getSource, listSources, loadSource } from './registry.ts'
import { writeUpload } from './sources/uploads.ts'
import { openMemoryDb } from './store/index.ts'

const tempDirs: string[] = []

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** Two notebooks, each with one indexed folder source mentioning "inode". */
async function twoNotebooks() {
  const db = openMemoryDb()
  const os = createNotebook(db, { name: 'Operating systems' })
  const mine = await tempDir('corvus-nb-default-')
  const theirs = await tempDir('corvus-nb-os-')
  await writeFile(join(mine, 'a.md'), '# Mine\nThe inode table, in my notes.\n')
  await writeFile(join(theirs, 'b.md'), '# Theirs\nThe inode cache, in the OS notes.\n')
  await indexSource(
    db,
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: mine }),
  )
  await indexSource(
    db,
    await addSource(db, { notebookId: os.id, id: 'os-notes', kind: 'folder', rootPath: theirs }),
  )
  return { db, os }
}

function tool(name: string) {
  const found = corvusTools.find((t) => t.name === name)
  if (!found) throw new Error(`Missing tool: ${name}`)
  return found
}

describe('notebooks', () => {
  it('starts with the default notebook the migration made', () => {
    const db = openMemoryDb()
    expect(listNotebooks(db)).toEqual([
      { id: DEFAULT_NOTEBOOK_ID, name: 'My notebook', createdAt: expect.any(String) },
    ])
  })

  it('makes ids from names, numbering ones already taken', () => {
    expect(slugify('Systems programming in C')).toBe('systems-programming-in-c')
    expect(slugify('Ünïcode   &  Stuff!')).toBe('unicode-stuff')
    expect(slugify('???')).toBe('notebook')

    const db = openMemoryDb()
    expect(createNotebook(db, { name: '  OS  ' })).toMatchObject({ id: 'os', name: 'OS' })
    expect(createNotebook(db, { name: 'OS' }).id).toBe('os-2')
    expect(createNotebook(db, { name: 'Linux', id: 'lx' }).id).toBe('lx')
    expect(() => createNotebook(db, { name: 'Again', id: 'lx' })).toThrow('already exists')
    expect(() => createNotebook(db, { name: '   ' })).toThrow('needs a name')
  })

  it('renames a notebook', () => {
    const db = openMemoryDb()
    expect(renameNotebook(db, 'default', 'Systems programming')?.name).toBe('Systems programming')
    expect(renameNotebook(db, 'missing', 'X')).toBeNull()
  })

  it('keeps source ids unique across notebooks and names the one that has it', async () => {
    const { db, os } = await twoNotebooks()
    const dir = await tempDir('corvus-nb-dup-')
    await expect(
      addSource(db, { notebookId: os.id, id: 'notes', kind: 'folder', rootPath: dir }),
    ).rejects.toThrow('already used in notebook default')
    await expect(
      addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: dir }),
    ).rejects.toThrow('Source already exists: notes')
  })

  it('scopes search, tools and the digest to one notebook', async () => {
    const { db, os } = await twoNotebooks()

    expect(search(db, 'inode', { notebookId: os.id }).map((h) => h.sourceId)).toEqual(['os-notes'])

    const ctx = createToolContext(db, os.id)
    expect(await tool('sources').run(ctx, {})).toContain('os-notes')
    expect(await tool('sources').run(ctx, {})).not.toContain('- notes ')
    expect(await tool('search').run(ctx, { query: 'inode' })).not.toContain('notes:a.md')
    await expect(ctx.loadSource('notes')).rejects.toThrow('Unknown source: notes')
    expect(await tool('read').run(ctx, { ref: 'notes:a.md' })).toContain('Unknown source: notes')
    expect(await tool('read').run(ctx, { ref: 'os-notes:b.md' })).toContain('inode cache')

    const digest = await buildDigest(db, os.id, ctx.loadSource)
    expect(digest.text).toContain('## os-notes')
    expect(digest.text).not.toContain('## notes')
  })

  it('saves artifacts into the notebook of the tool context', async () => {
    const { db, os } = await twoNotebooks()
    const thread = createThread(db, { notebookId: os.id })
    const ctx = createToolContext(db, os.id, { threadId: thread.id, model: null })
    await tool('save_flashcards').run(ctx, {
      title: 'Caches',
      scope: {},
      cards: [{ front: 'f', back: 'b', citations: ['os-notes:b.md#L2'] }],
    })
    expect(listArtifacts(db, os.id).map((a) => a.title)).toEqual(['Caches'])
    expect(listArtifacts(db, 'default')).toEqual([])
  })

  it("deletes a notebook with its chats, library and sources, and only Corvus's copies", async () => {
    const { db, os } = await twoNotebooks()
    const uploadsDir = await tempDir('corvus-nb-uploads-')
    const guidesDir = await tempDir('corvus-nb-guides-')
    const upload = await writeUpload(uploadsDir, 'os-upload', 'up.md', '# Up\n')
    await addSource(db, { notebookId: os.id, id: 'os-upload', kind: 'file', rootPath: upload })
    const theirs = getSource(db, 'os-notes')?.rootPath ?? ''

    const keptThread = createThread(db, { notebookId: 'default' })
    const goneThread = createThread(db, { notebookId: os.id })
    await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'flashcards',
        title: 'OS deck',
        scope: {},
        payload: { cards: [{ front: 'f', back: 'b', citations: ['os-notes:b.md#L2'] }] },
      },
      { notebookId: os.id, threadId: goneThread.id, model: null },
    )

    expect(
      await deleteNotebook(db, os.id, {
        uploadsDir,
        guidesDir,
        booksDir: join(guidesDir, '..', 'books'),
      }),
    ).toEqual(['os-notes', 'os-upload'])
    expect(getNotebook(db, os.id)).toBeNull()
    expect(getThread(db, goneThread.id)).toBeNull()
    expect(listArtifacts(db, os.id)).toEqual([])
    expect(listSources(db, os.id)).toEqual([])
    expect(existsSync(upload)).toBe(false)
    expect(existsSync(join(theirs, 'b.md'))).toBe(true)

    expect(listThreads(db, 'default').map((t) => t.id)).toEqual([keptThread.id])
    expect(listSources(db, 'default').map((s) => s.id)).toEqual(['notes'])
    expect(
      await deleteNotebook(db, os.id, {
        uploadsDir,
        guidesDir,
        booksDir: join(guidesDir, '..', 'books'),
      }),
    ).toBeNull()
  })
})
