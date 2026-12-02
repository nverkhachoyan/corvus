import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAnnotation, saveProgress } from '../annotations.ts'
import { createAside } from '../asides.ts'
import { bookBlocks, buildBook } from '../books.ts'
import { createThread, getMessages } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import type { ChatEvent, ChatProvider, Detection, TurnInput } from '../providers/types.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/index.ts'
import { openMemoryDb } from '../store/index.ts'
import { buildDigest } from './digest.ts'
import { readingHeader } from './study.ts'
import { corvusTools, createToolContext } from './tools.ts'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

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
  const dir = await mkdtemp(join(tmpdir(), 'corvus-study-'))
  dirs.push(dir)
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

    const calls: TurnInput[] = []
    const provider: ChatProvider = {
      id: 'fake',
      label: 'Fake',
      async detect(): Promise<Detection> {
        return { available: true, detail: 'fake' }
      },
      async listModels() {
        return [{ id: 'default', label: 'Default' }]
      },
      async *turn(input: TurnInput): AsyncIterable<ChatEvent> {
        calls.push(input)
        yield { type: 'text', text: 'It is about disks.' }
        yield { type: 'done', status: 'completed' }
      },
    }
    const thread = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, thread.id, 'What am I reading?', {
      reading: { bookId: 'bk', chapter: 'ch06', section: 'ch06/01-disks.md' },
    })
    expect(calls[0]?.prompt).toBe(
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
