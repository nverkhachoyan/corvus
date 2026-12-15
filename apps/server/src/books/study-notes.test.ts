import { join } from 'node:path'
import { studyNotesFileName } from '@corvus/shared/books'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { runBook } from '../cli/books.ts'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { createAnnotation } from './annotations.ts'
import { buildBook } from './build.ts'
import { readBook } from './meta.ts'
import { recordRecall } from './recalls.ts'
import { fileBlocks } from './split.ts'
import { bookStudyNotes } from './study-notes.ts'
import { recordTermResults, saveTerms } from './terms.ts'

const CHAPTER = [
  '# Chapter 6: Files',
  '',
  'Intro to *files*.',
  '',
  '## Disks',
  '',
  'A platter is one spinning surface.',
  '',
  'An inode holds the metadata of a file.',
  '',
  '## Structure',
  '',
  'Directories map names to inodes.',
  '',
].join('\n')

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-study-notes-')
  const built = buildBook({
    chapter: '06',
    transcription: {
      chapterFile: '06-files.md',
      text: CHAPTER,
      bytes: Buffer.from(CHAPTER),
      figures: [],
    },
    title: 'Operating Systems: Three *Easy* Pieces',
    author: 'Remzi',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(join(dir, 'books'), 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const source = await loadSource(db, 'bk')
  const book = await readBook(source)
  const chapter = book.chapters[0]
  const [disks, structure] = chapter?.sections ?? []
  if (!chapter || !disks || !structure) throw new Error('unexpected book shape')
  const blockOf = async (file: string, text: string) => {
    const found = fileBlocks(await source.read(file)).find((b) => b.block.text.includes(text))
    if (!found) throw new Error(`no block with ${text}`)
    return found.id
  }
  return {
    db,
    chapter,
    disks,
    structure,
    intro: await blockOf(chapter.front, 'Intro'),
    platter: await blockOf(disks.file, 'platter'),
    inode: await blockOf(disks.file, 'inode'),
    directories: await blockOf(structure.file, 'Directories'),
  }
}

async function studied() {
  const s = await setup()
  const { db, chapter, disks, structure } = s
  saveTerms(db, {
    notebookId: 'default',
    bookId: 'bk',
    threadId: null,
    terms: [
      {
        term: 'Inode',
        definition: 'Holds a file’s metadata.',
        ...at(chapter.id, disks.file, s.inode),
      },
      {
        term: 'Directory',
        definition: 'Maps names\nto inodes.',
        ...at(chapter.id, structure.file, s.directories),
      },
      {
        term: 'Platter',
        definition: 'A spinning surface.',
        ...at(chapter.id, disks.file, s.platter),
      },
    ],
  })
  recordTermResults(db, 'bk', [
    { term: 'inode', result: 'missed' },
    { term: 'platter', result: 'knew' },
  ])
  await createAnnotation(db, 'default', {
    sourceId: 'bk',
    block: s.inode,
    tags: ['confused'],
    note: 'Not the **data** itself.',
  })
  await createAnnotation(db, 'default', {
    sourceId: 'bk',
    block: s.platter,
    quote: 'spinning surface',
    tags: ['key'],
  })
  await createAnnotation(db, 'default', { sourceId: 'bk', block: s.intro, note: 'Start here.' })
  recordRecall(
    db,
    {
      notebookId: 'default',
      bookId: 'bk',
      chapter: chapter.id,
      file: disks.file,
      outcome: 'partial',
      peeked: true,
      gaps: 'what an inode stores',
      threadId: null,
    },
    () => new Date('2026-12-02T06:00:00Z'),
  )
  return s
}

const at = (chapter: string, file: string, block: string) => ({ chapter, file, block })

describe('bookStudyNotes', () => {
  it('writes terms, notes and recall gaps chapter by chapter in book order', async () => {
    const { db } = await studied()
    const markdown = await bookStudyNotes(db, 'default', 'bk', { zone: 'America/Los_Angeles' })
    expect(markdown).toBe(
      [
        '# Operating Systems: Three \\*Easy\\* Pieces',
        '',
        'Remzi',
        '',
        'Study notes from Corvus.',
        '',
        '## Chapter 6: Files',
        '',
        '**Key terms**',
        '',
        '- **Inode**: Holds a file’s metadata. *(missed last time)*',
        '- **Platter**: A spinning surface.',
        '- **Directory**: Maps names to inodes.',
        '',
        '> Intro to *files*.',
        '',
        'Start here.',
        '',
        '### Disks',
        '',
        '> spinning surface',
        '',
        '#key',
        '',
        '> An inode holds the metadata of a file.',
        '',
        '#confused',
        '',
        'Not the **data** itself.',
        '',
        "*Last recall, 2026-12-01: partial, looked back. Couldn't recall: what an inode stores*",
        '',
      ].join('\n'),
    )
  })

  it('keeps only notes with the tag, and says when nothing is there', async () => {
    const { db } = await studied()
    const tagged = await bookStudyNotes(db, 'default', 'bk', { tag: '#Confused', zone: null })
    expect(tagged).toContain('Study notes tagged #confused, from Corvus.')
    expect(tagged).toContain('> An inode holds the metadata of a file.')
    expect(tagged).not.toContain('Key terms')
    expect(tagged).not.toContain('spinning surface')
    expect(tagged).not.toContain('Last recall')
    expect(await bookStudyNotes(db, 'default', 'bk', { tag: 'nope', zone: null })).toContain(
      'No notes tagged #nope in this book yet.',
    )

    const empty = await setup()
    expect(await bookStudyNotes(empty.db, 'default', 'bk', { zone: null })).toBe(
      '# Operating Systems: Three \\*Easy\\* Pieces\n\nRemzi\n\nNo notes, key terms or recalls for this book yet.\n',
    )
  })

  it('refuses a book of another notebook', async () => {
    const { db } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    await expect(bookStudyNotes(db, other.id, 'bk', { zone: null })).rejects.toThrow(
      'Unknown book: bk',
    )
  })

  it('is served as a Markdown download and printed by the CLI', async () => {
    const { db } = await studied()
    const other = createNotebook(db, { name: 'Other' })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const url = 'http://127.0.0.1:4321/api/notebooks'
    const res = await app.request(
      `${url}/default/books/bk/study-notes?tag=key&tz=${encodeURIComponent('Pacific/Kiritimati')}`,
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="operating-systems-three-easy-pieces-notes.md"',
    )
    const body = await res.text()
    expect(body).toContain('> spinning surface')
    expect(body).not.toContain('#confused')
    expect((await app.request(`${url}/${other.id}/books/bk/study-notes`)).status).toBe(404)
    expect((await app.request(`${url}/default/books/nope/study-notes`)).status).toBe(404)

    const out: string[] = []
    const err: string[] = []
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }
    const resolver = () => 'default'
    expect(await runBook(['notes', 'bk', '--tag', 'confused'], db, io, resolver)).toBe(0)
    expect(out.join('\n')).toContain('Not the **data** itself.')
    expect(await runBook(['notes', 'missing'], db, io, resolver)).toBe(1)
    expect(err).toEqual(['Unknown book: missing'])
  })
})

describe('studyNotesFileName', () => {
  it('folds the title into a short file name', () => {
    expect(studyNotesFileName('Café: Ünïcode — Basics')).toBe('cafe-unicode-basics-notes.md')
    expect(studyNotesFileName('日本語')).toBe('book-notes.md')
    expect(studyNotesFileName('a'.repeat(80))).toBe(`${'a'.repeat(60)}-notes.md`)
  })
})
