import { join } from 'node:path'
import { createFakeProvider } from '@corvus/provider-testing/fake'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { reviewFlashcard } from '../artifacts/fsrs.ts'
import { saveArtifact } from '../artifacts/store.ts'
import { createAnnotation, saveProgress } from '../books/annotations.ts'
import { createAside } from '../books/asides.ts'
import { buildBook } from '../books/build.ts'
import { bookBlocks } from '../books/meta.ts'
import { recordTermResults, saveTerms } from '../books/terms.ts'
import { createThread, getMessages } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { writeStudyLog } from '../study-log.ts'
import { buildDigest } from './digest.ts'
import { readingHeader } from './study.ts'
import { corvusTools, createToolContext } from './tools.ts'

const CHAPTER = [
  '# Chapter 6: Files',
  '',
  'Intro.',
  '',
  '## Disks',
  '',
  'A platter has two surfaces and a seek time.',
  '',
  'Tracks hold sectors, each of 512 bytes on older disks.',
  '',
  '## Structure',
  '',
  'Block groups.',
  '',
].join('\n')

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-study-')
  const built = buildBook({
    chapter: '06',
    transcription: {
      chapterFile: '06-files.md',
      text: CHAPTER,
      bytes: Buffer.from(CHAPTER),
      figures: [],
    },
    title: 'Book',
    author: 'Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(join(dir, 'books'), 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const blocks = [...(await bookBlocks(await loadSource(db, 'bk'))).values()]
  const find = (file: string, n: number) => {
    const block = blocks.filter((b) => b.file === file)[n]
    if (!block) throw new Error(`no block ${n} in ${file}`)
    return block
  }
  return { db, find, ctx: createToolContext(db, 'default') }
}

function tool(name: string) {
  const found = corvusTools.find((t) => t.name === name)
  if (!found) throw new Error(`Missing tool: ${name}`)
  return found
}

describe('book_toc', () => {
  it('outlines the book with where the learner is, then a chapter with refs and marks', async () => {
    const { db, find, ctx } = await setup()
    expect(await tool('book_toc').run(ctx, { source: 'bk' })).toContain(
      'Not opened in the Reader yet.',
    )

    saveProgress(db, 'default', 'bk', 'ch06', { file: 'ch06/01-disks.md' })
    const tracks = find('ch06/01-disks.md', 2)
    await createAnnotation(db, 'default', { sourceId: 'bk', block: tracks.id, tags: ['key'] })
    await createAside(db, 'bk', {
      at: tracks.id,
      title: 'Sectors',
      body: 'Small.',
      by: 'corvus',
    })

    const outline = await tool('book_toc').run(ctx, { source: 'bk' })
    expect(outline).toContain('Book, Author (bk): 1 chapter.')
    expect(outline).toContain('Last read: ch06, "Disks" (bk:ch06/01-disks.md).')
    expect(outline).toContain('- ch06: Chapter 6: Files · 2 sections · opened 1/2')

    const chapter = await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' })
    expect(chapter).toContain('Front matter (title, contents, opening): bk:ch06/00-front.md')
    expect(chapter).toContain(
      "1. bk:ch06/01-disks.md — Disks · 1 learner's mark · 1 aside · last read",
    )
    expect(chapter).toContain('2. bk:ch06/02-structure.md — Structure')

    await expect(tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch09' })).rejects.toThrow(
      'bk has no chapter "ch09". Chapters: ch06',
    )
    await expect(tool('book_toc').run(ctx, { source: 'nope' })).rejects.toThrow(
      'There is no book "nope" in this notebook.',
    )
  })

  it('counts the flashcards that cite each section and says which sections have none', async () => {
    const { db, find, ctx } = await setup()
    const platter = find('ch06/01-disks.md', 1)
    const tracks = find('ch06/01-disks.md', 2)
    const deckId = saveArtifact(db, {
      kind: 'flashcards',
      title: 'Disks',
      scope: { query: 'disks' },
      model: 'test-model',
      notebookId: 'default',
      threadId: null,
      provenance: [],
      payload: {
        cards: [
          {
            front: 'Surfaces?',
            back: 'Two',
            citations: [`bk:ch06/01-disks.md#${platter.id}`, `bk:ch06/01-disks.md#${tracks.id}`],
          },
          { front: 'Sector size?', back: '512', citations: [`bk:ch06/01-disks.md#${tracks.id}`] },
          { front: 'Elsewhere?', back: 'No', citations: ['other:notes.md#L1'] },
        ],
      },
    })
    reviewFlashcard(db, deckId, 1, 'good', new Date('2026-01-01T00:00:00Z'))

    const outline = await tool('book_toc').run(ctx, { source: 'bk' })
    expect(outline).toContain('- ch06: Chapter 6: Files · 2 sections · cards on 1/2')

    const chapter = await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' })
    expect(chapter).toContain('1. bk:ch06/01-disks.md — Disks · 2 cards (1 due)')
    expect(chapter).toMatch(/2\. bk:ch06\/02-structure\.md — Structure\n/)
    expect(chapter).toContain('Flashcards cite 1 of 2 sections; the others have none.')
  })

  it('says when no flashcard cites the chapter', async () => {
    const { ctx } = await setup()
    const chapter = await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' })
    expect(chapter).toContain('No flashcard cites this chapter yet.')
    expect(await tool('book_toc').run(ctx, { source: 'bk' })).not.toContain('cards on')
  })

  it('lists the chapter’s key terms in section order, and counts them in the outline and digest', async () => {
    const { db, find, ctx } = await setup()
    const before = await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' })
    expect(before.split('\n').at(-1)).toBe('No key terms saved for this chapter yet.')
    expect((await buildDigest(db, 'default', ctx.loadSource)).text).not.toContain('key term')

    const groups = find('ch06/02-structure.md', 1)
    const platter = find('ch06/01-disks.md', 1)
    const tracks = find('ch06/01-disks.md', 2)
    const at = (file: string, block: string) => ({ chapter: 'ch06', file, block })
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [
        { term: 'block group', definition: 'A run of blocks.', ...at(groups.file, groups.id) },
        { term: 'sector', definition: 'The smallest unit.', ...at(tracks.file, tracks.id) },
        { term: 'platter', definition: 'A spinning disk.', ...at(platter.file, platter.id) },
      ],
    })

    const outline = await tool('book_toc').run(ctx, { source: 'bk' })
    expect(outline).toContain('- ch06: Chapter 6: Files · 2 sections · 3 key terms')

    const chapter = await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' })
    expect(chapter.split('\n').slice(-4)).toEqual([
      "Key terms in the learner's glossary for this chapter, in section order (use these words as defined):",
      `- platter (bk:ch06/01-disks.md#${platter.id}): A spinning disk.`,
      `- sector (bk:ch06/01-disks.md#${tracks.id}): The smallest unit.`,
      `- block group (bk:ch06/02-structure.md#${groups.id}): A run of blocks.`,
    ])

    expect((await buildDigest(db, 'default', ctx.loadSource)).text).toContain(
      "3 key terms saved in the learner's glossary; book_toc with a chapter lists that chapter's with definitions.",
    )

    recordTermResults(db, 'bk', [
      { term: 'sector', result: 'missed' },
      { term: 'platter', result: 'knew' },
    ])
    recordTermResults(db, 'bk', [{ term: 'sector', result: 'muddled' }])
    expect(await tool('book_toc').run(ctx, { source: 'bk' })).toContain(
      '- ch06: Chapter 6: Files · 2 sections · 3 key terms (1 shaky)',
    )
    const tested = await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' })
    expect(tested.split('\n').slice(-3, -1)).toEqual([
      `- platter (bk:ch06/01-disks.md#${platter.id}): A spinning disk. [knew when last tested]`,
      `- sector (bk:ch06/01-disks.md#${tracks.id}): The smallest unit. [muddled when last tested, slipped 2 of 2]`,
    ])
    expect((await buildDigest(db, 'default', ctx.loadSource)).text).toContain(
      'Muddled or missed when last tested: sector.',
    )

    const sectorLine = async () =>
      (await tool('book_toc').run(ctx, { source: 'bk', chapter: 'ch06' }))
        .split('\n')
        .find((line) => line.startsWith('- sector'))
    recordTermResults(db, 'bk', [{ term: 'sector', result: 'knew' }])
    expect(await sectorLine()).toContain(
      '[knew when last tested, slipped 2 of 3; known 1 time in a row since, coming back to check it stuck]',
    )
    recordTermResults(db, 'bk', [{ term: 'sector', result: 'knew' }])
    recordTermResults(db, 'bk', [{ term: 'sector', result: 'knew' }])
    expect(await sectorLine()).toContain(
      '[knew when last tested, slipped 2 of 5; known 3 times in a row since, settled]',
    )
  })
})

describe('list_annotations', () => {
  it('lists the learner’s marks with refs, places, words and notes, filtered by tag', async () => {
    const { db, find, ctx } = await setup()
    const platter = find('ch06/01-disks.md', 1)
    const tracks = find('ch06/01-disks.md', 2)
    await createAnnotation(db, 'default', {
      sourceId: 'bk',
      block: platter.id,
      tags: ['confused'],
      quote: 'seek time',
    })
    await createAnnotation(db, 'default', {
      sourceId: 'bk',
      block: tracks.id,
      tags: ['confused', 'key'],
      note: 'Why 512?\nAsk later.',
    })
    await createAnnotation(db, 'default', { sourceId: 'bk', block: tracks.id, tags: ['revisit'] })

    const confused = await tool('list_annotations').run(ctx, { tag: '#Confused' })
    expect(confused.split('\n')).toEqual([
      '2 marked passages, in book order:',
      `- bk:ch06/01-disks.md#${platter.id} (Chapter 6: Files › Disks) #confused`,
      '  words marked: "seek time"',
      `- bk:ch06/01-disks.md#${tracks.id} (Chapter 6: Files › Disks) #confused #key`,
      '  starts: "Tracks hold sectors, each of 512 bytes on older disks."',
      '  note: Why 512? Ask later.',
    ])

    const first = await tool('list_annotations').run(ctx, { source: 'bk', limit: 1 })
    expect(first.split('\n')[0]).toBe('3 marked passages, first 1, in book order:')

    expect(await tool('list_annotations').run(ctx, { tag: 'question' })).toBe(
      'No marked passages match. Tags in use: confused (2), key (1), revisit (1).',
    )
  })
})

describe('the agent’s view of a book', () => {
  it('lists the book in sources and digests it in a few lines', async () => {
    const { db, find, ctx } = await setup()
    saveProgress(db, 'default', 'bk', 'ch06', { file: 'ch06/02-structure.md' })
    await createAnnotation(db, 'default', {
      sourceId: 'bk',
      block: find('ch06/01-disks.md', 1).id,
      tags: ['confused'],
    })

    expect(await tool('sources').run(ctx, {})).toContain(
      '  "Book", 1 chapter; last read ch06 "Structure"',
    )

    const digest = await buildDigest(db, 'default', ctx.loadSource)
    expect(digest.text).toContain('## bk (book)')
    expect(digest.text).toContain('Book, Author: the book itself, 1 chapter in 2 sections')
    expect(digest.text).toContain(
      'Last read: Chapter 6: Files, "Structure" (bk:ch06/02-structure.md).',
    )
    expect(digest.text).toContain("The learner's tags: 1 marked passage: confused (1).")
    expect(digest.text).toContain('call book_toc')
    expect(digest.text).not.toContain('book.yaml lists')
  })

  it('tells a turn from the Reader what is open, without storing it in the thread', async () => {
    const { db, find } = await setup()
    const source = await loadSource(db, 'bk')
    const tracks = find('ch06/01-disks.md', 2)
    expect(
      await readingHeader(source, {
        bookId: 'bk',
        chapter: 'ch06',
        section: 'ch06/01-disks.md',
        block: tracks.id,
      }),
    ).toBe(
      [
        '[Currently reading in the Reader, beside this chat]',
        'Book: Book (bk)',
        'Chapter: Chapter 6: Files (ch06)',
        'Section: Disks — bk:ch06/01-disks.md',
        `Paragraph in view: bk:ch06/01-disks.md#${tracks.id}`,
      ].join('\n'),
    )
    expect(await readingHeader(source, { bookId: 'bk', chapter: 'ch09' })).toBeNull()

    const provider = createFakeProvider({
      turn: () => [
        { type: 'text', text: 'It is about disks.' },
        { type: 'done', status: 'completed' },
      ],
    })
    const thread = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, thread.id, 'What am I reading?', {
      reading: { bookId: 'bk', chapter: 'ch06', section: 'ch06/01-disks.md' },
    })
    expect(provider.calls[0]?.prompt).toBe(
      [
        '[Currently reading in the Reader, beside this chat]',
        'Book: Book (bk)',
        'Chapter: Chapter 6: Files (ch06)',
        'Section: Disks — bk:ch06/01-disks.md',
        '',
        'What am I reading?',
      ].join('\n'),
    )
    expect(getMessages(db, thread.id)[0]?.content).toBe('What am I reading?')
  })
})

describe('the study log in the agent’s context', () => {
  it('puts entries with ids in the digest, the read chapter first, and the chapter’s in the header', async () => {
    const { db, find, ctx } = await setup()
    const opts = { loadSource: ctx.loadSource, threadId: null, requireRefs: false, dedupe: true }
    const written = await writeStudyLog(
      db,
      'default',
      [
        {
          kind: 'misconception',
          title: 'Thinks a track is a sector',
          refs: [`bk:ch06/01-disks.md#${find('ch06/01-disks.md', 2).id}`],
        },
        { kind: 'exercise', title: 'Ex 2.1: hexdump', exercise: '2.1', status: 'in_progress' },
        { kind: 'insight', title: 'Seek time dominates small reads' },
      ],
      { ...opts, now: () => new Date('2026-11-01T00:00:00Z') },
    )
    if (!written.ok) throw new Error(written.errors.join('\n'))
    const [track, hexdump] = written.changes.map((c) => c.entry)
    await writeStudyLog(db, 'default', [{ id: hexdump?.id, body: 'started' }], opts)
    saveProgress(db, 'default', 'bk', 'ch06', { file: 'ch06/01-disks.md' })

    const digest = (await buildDigest(db, 'default', ctx.loadSource)).text
    const section = digest.slice(digest.indexOf('## Study log')).split('\n\n## ')[0] ?? ''
    expect(section.split('\n').slice(1)).toEqual([
      'Entries: exercise in_progress 1, insight 1, misconception open 1. Update an entry by its [id] with log_study; list_study_log shows the rest.',
      `- [${track?.id}] misconception · open · bk ch06 — Thinks a track is a sector`,
      `- [${hexdump?.id}] exercise · in_progress · ch02 ex 2.1 — Ex 2.1: hexdump`,
    ])

    const source = await loadSource(db, 'bk')
    const header = await readingHeader(
      source,
      { bookId: 'bk', chapter: 'ch06' },
      { db, notebookId: 'default' },
    )
    expect(header?.split('\n').slice(-2)).toEqual([
      'Study log for this chapter:',
      `- [${track?.id}] misconception · open · bk ch06 — Thinks a track is a sector`,
    ])
  })
})
