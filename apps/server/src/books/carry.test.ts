import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { saveGenerated } from '../artifacts/save.ts'
import { loadSource } from '../registry.ts'
import { parseRef, resolveBlock } from '../sources/refs.ts'
import { openMemoryDb } from '../store/db.ts'
import { addBook } from './add.ts'
import { bookProgress, createAnnotation, saveProgress } from './annotations.ts'
import { CHAPTER, transcriptionFolder } from './books.fixtures.ts'
import { carrySectionState, sectionMoves } from './carry.ts'
import { bookBlocks } from './meta.ts'
import { bookRecalls, recordRecall } from './recalls.ts'
import { bookWarmups, recordWarmup } from './warmups.ts'

const part = (file: string, slug: string, ids: string[]) => ({ file, slug, title: slug, ids })

describe('sectionMoves', () => {
  it('follows most of a section’s blocks, then its slug, else drops it', () => {
    const moves = sectionMoves(
      [
        part('ch01/01-a.md', 'a', ['b1', 'b2', 'b3']),
        part('ch01/02-b.md', 'b', ['b4']),
        part('ch01/03-c.md', 'c', ['b5']),
        part('ch01/04-d.md', 'd', ['b6']),
      ],
      [
        part('ch01/01-new.md', 'new', ['b0', 'b1']),
        part('ch01/02-a.md', 'a', ['b2', 'b3']),
        part('ch01/03-b.md', 'b', ['b9']),
      ],
    )
    expect([...moves]).toEqual([
      ['ch01/01-a.md', 'ch01/02-a.md'],
      ['ch01/02-b.md', 'ch01/03-b.md'],
      ['ch01/03-c.md', null],
      ['ch01/04-d.md', null],
    ])
  })
})

const WITH_INTRO = CHAPTER.replace(
  '<a id="disks"></a>',
  '## Opening\n\nA short opening section.\n\n<a id="disks"></a>',
)

async function studiedBook() {
  const db = openMemoryDb()
  const folder = await transcriptionFolder()
  const booksDir = join(await tempDir('corvus-book-'), 'books')
  const base = { id: 'bk', notebookId: 'default', folder, chapter: '06', booksDir }
  await addBook(db, { ...base, title: 'Book', author: 'Author' })
  const at = () => new Date('2026-12-01T10:00:00Z')
  const section = { notebookId: 'default', bookId: 'bk', chapter: 'ch06', threadId: null }
  recordRecall(
    db,
    { ...section, file: 'ch06/02-structure.md', outcome: 'shaky', peeked: false, gaps: 'x' },
    at,
  )
  recordWarmup(db, { ...section, file: 'ch06/01-disks.md', questions: ['What spins?'] }, at)
  saveProgress(db, 'default', 'bk', 'ch06', { file: 'ch06/01-disks.md', scrollY: 40 }, at)
  saveProgress(db, 'default', 'bk', 'ch06', { file: 'ch06/02-structure.md', scrollY: 90 }, at)
  const blocks = await bookBlocks(await loadSource(db, 'bk'))
  const structure = [...blocks.values()].find((b) => b.file === 'ch06/02-structure.md')
  const note = await createAnnotation(db, 'default', {
    sourceId: 'bk',
    block: structure?.id ?? '',
    note: 'tables',
  })
  return { db, folder, base, note }
}

describe('re-adding a chapter whose sections shift', () => {
  it('moves recalls, warm-ups, opens, progress and notes to the renamed files', async () => {
    const { db, folder, base, note } = await studiedBook()
    await writeFile(join(folder, 'chapters', '06-filesystems.md'), WITH_INTRO)
    const result = await addBook(db, { ...base, replace: true })

    expect(result.sections).toBe(3)
    expect(result.carried).toEqual({ moved: 2, dropped: [] })
    expect(bookRecalls(db, 'bk').map((r) => r.file)).toEqual(['ch06/03-structure.md'])
    expect(bookWarmups(db, 'bk').map((w) => w.file)).toEqual(['ch06/02-disks.md'])
    const [progress] = bookProgress(db, 'bk')
    expect(progress).toMatchObject({
      lastFile: 'ch06/03-structure.md',
      opened: ['ch06/02-disks.md', 'ch06/03-structure.md'],
      scroll: { 'ch06/02-disks.md': 40, 'ch06/03-structure.md': 90 },
    })
    const opens = db.prepare('SELECT file FROM section_opens ORDER BY file').all()
    expect(opens.map((row) => row.file)).toEqual(['ch06/02-disks.md', 'ch06/03-structure.md'])
    const path = db.prepare('SELECT path FROM annotations WHERE id = ?').get(note.id)?.path
    expect(path).toBe('ch06/03-structure.md')
  })

  it('keeps block cites made before the re-add readable and savable', async () => {
    const { db, folder, base, note } = await studiedBook()
    const cite = `bk:ch06/02-structure.md#${note.block}`
    await writeFile(join(folder, 'chapters', '06-filesystems.md'), WITH_INTRO)
    await addBook(db, { ...base, replace: true })
    const source = await loadSource(db, 'bk')

    expect((await resolveBlock(source, parseRef(cite))).path).toBe('ch06/03-structure.md')
    const saved = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'flashcards',
        title: 'Structure',
        scope: {},
        payload: { cards: [{ front: 'What is a table?', back: 'A table.', citations: [cite] }] },
      },
      { notebookId: 'default', threadId: null, model: 'test-model' },
    )
    expect(saved).toMatchObject({ ok: true })
    const row = db.prepare('SELECT payload_json FROM artifacts').get()
    expect(String(row?.payload_json)).toContain(`bk:ch06/03-structure.md#${note.block}`)
  })

  it('reports sections with study state that no new section holds, and leaves their rows', async () => {
    const { db } = await studiedBook()
    const blocks = await bookBlocks(await loadSource(db, 'bk'))
    const ids = (file: string) =>
      [...blocks.values()].filter((b) => b.file === file).map((b) => b.id)
    const before = [
      part('ch06/01-disks.md', 'disks', ids('ch06/01-disks.md')),
      { ...part('ch06/02-structure.md', 'structure', []), title: 'Structure' },
    ]
    const after = [part('ch06/01-disks.md', 'disks', ids('ch06/01-disks.md'))]
    expect(carrySectionState(db, 'bk', before, after)).toEqual({
      moved: 0,
      dropped: ['Structure'],
    })
    expect(bookRecalls(db, 'bk').map((r) => r.file)).toEqual(['ch06/02-structure.md'])
    expect(bookProgress(db, 'bk')[0]).toMatchObject({
      lastFile: null,
      opened: ['ch06/01-disks.md'],
    })
  })
})
