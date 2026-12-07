import type { DatabaseSync } from 'node:sqlite'
import type { BookSectionDto } from '@corvus/shared/books'
import { z } from 'zod'
import { getSource, loadSource } from '../registry.ts'
import { type BookFile, readBookFiles } from '../sources/index.ts'
import { addBook } from './add.ts'
import { listOverrides, reopenFixedFlags, saveOverride, setBlockFlagsFixed } from './flags.ts'
import { BOOK_META_FILE, type BookMeta, bookBlocks, parseBookMeta, readBook } from './meta.ts'
import { findLines } from './patch.ts'
import {
  assignBlockIds,
  blockHash,
  chapterHasSectionHeadings,
  type FileBlock,
  fileBlocks,
  isUnmarked,
  type SectionSplit,
  scanBlocks,
  splitLines,
} from './split.ts'

/** Where a block of a book is in its chapter's `original/` transcription. */
export type BlockPlace = {
  rootPath: string
  notebookId: string
  meta: BookMeta
  chapter: BookMeta['chapters'][number]
  files: BookFile[]
  /** The chapter's original transcription. */
  original: string
  /** The block's text, without trailing newlines. */
  oldText: string
  /** Its offset in `original`. */
  at: number
  /** The PDF page it starts on, for a book from a PDF. */
  page: number | null
  /** The block above it in the same reading-copy file, if any, placed in `original` too. */
  above: { id: string; text: string; at: number; heading: boolean } | null
}

export async function locateBlock(
  db: DatabaseSync,
  bookId: string,
  blockId: string,
): Promise<BlockPlace> {
  const record = getSource(db, bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${bookId}`)
  const source = await loadSource(db, bookId)
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  const target = (await bookBlocks(source)).get(blockId)
  if (!target) throw new Error(`No block ${blockId} in ${bookId}`)
  const chapter = meta.chapters.find((c) => c.id === target.chapter)
  if (!chapter) throw new Error(`No chapter ${target.chapter} in ${bookId}`)

  // The block's text, and which of the chapter's blocks with that same text it is.
  const all: (FileBlock & { file: string })[] = []
  for (const file of [chapter.front, ...chapter.sections.map((s) => s.file)]) {
    all.push(...fileBlocks(await source.read(file)).map((b) => ({ ...b, file })))
  }
  const index = all.findIndex((b) => b.id === blockId)
  const own = all[index]
  if (!own) throw new Error(`No block ${blockId} in ${chapter.id}`)
  const textOf = (b: FileBlock): string => b.block.text.replace(/\n+$/, '')

  const files = await readBookFiles(record.rootPath)
  const originalFile = files.find((f) => f.path === chapter.original.file)
  if (!originalFile) throw new Error(`${chapter.original.file} is missing from ${bookId}`)
  const original = Buffer.from(originalFile.data).toString('utf8')
  const place = (b: (typeof all)[number]): number => {
    const text = textOf(b)
    const nth = all.filter((x) => textOf(x) === text).indexOf(b)
    return findLines(original, text, 0, nth)
  }
  const oldText = textOf(own)
  const at = place(own)
  if (at < 0) throw new Error(`The block's text isn't in ${chapter.original.file}`)
  const prev = index > 0 ? all[index - 1] : undefined
  const prevAt = prev && prev.file === own.file ? place(prev) : -1
  const above =
    prev && prevAt >= 0
      ? { id: prev.id, text: textOf(prev), at: prevAt, heading: prev.block.kind === 'heading' }
      : null
  return {
    rootPath: record.rootPath,
    notebookId: record.notebookId,
    meta,
    chapter,
    files,
    original,
    oldText,
    at,
    page: pageOf(original, at),
    above,
  }
}

/**
 * A person's fix to one block: the chapter is written again with the block's new text, as
 * `--replace` writes it, so block ids and asides stay. The fix is kept and replayed on every
 * re-extraction; the block's flags close as fixed, and its asides take the new text as theirs.
 */
export async function overrideBlock(
  db: DatabaseSync,
  input: {
    bookId: string
    blockId: string
    text: string
    booksDir: string
    /** The text replaces this block and the one above it, joined into one. */
    joinAbove?: boolean
  },
): Promise<{ blockIds: string[] }> {
  const fixed = input.text.replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  if (fixed.trim() === '') throw new Error('A fix needs some text')
  if (/^<!-- b:[0-9a-f]+ -->$/m.test(fixed)) throw new Error("A fix can't hold a block marker")
  const located = await locateBlock(db, input.bookId, input.blockId)
  const { notebookId, chapter, files, original } = located
  const join = input.joinAbove ? joinSpan(located) : null
  const at = join?.at ?? located.at
  const page = join?.page ?? located.page
  const end = located.at + located.oldText.length
  const oldText = original.slice(at, end)
  // The page markers and anchors between the two blocks move below the joined one.
  const newText = join?.between ? `${fixed}\n\n${join.between}` : fixed
  if (oldText === newText) throw new Error('The fix is the same as the text')
  const text = original.slice(0, at) + newText + original.slice(end)
  await writeChapterText(db, {
    bookId: input.bookId,
    notebookId,
    chapter,
    files,
    booksDir: input.booksDir,
    text,
    lineUp: join ? { drop: input.blockId } : undefined,
  })

  const after = await bookBlocks(await loadSource(db, input.bookId))
  // A joined block lives on under the upper block's id.
  const keptId = join?.id ?? input.blockId
  saveOverride(db, {
    bookId: input.bookId,
    chapter: chapter.id,
    blockId: keptId,
    pdfPage: page,
    oldText,
    newText,
  })
  setBlockFlagsFixed(db, input.bookId, input.blockId)
  if (join) setBlockFlagsFixed(db, input.bookId, join.id)
  const kept = after.get(keptId)
  if (kept) {
    repinAsides(db, input.bookId, keptId, kept.hash)
    if (join) moveNotes(db, input.bookId, input.blockId, keptId, kept.hash)
  }
  return { blockIds: kept ? [kept.id] : [] }
}

/**
 * Writes a chapter again from new text for its `original/` transcription, as `--replace` writes
 * it (block ids kept where the blocks line up), keeping its figures and page images.
 */
async function writeChapterText(
  db: DatabaseSync,
  input: {
    bookId: string
    notebookId: string
    chapter: BookMeta['chapters'][number]
    files: BookFile[]
    booksDir: string
    text: string
    lineUp?: { drop?: string; rehash?: { id: string; hash: string } }
    splits?: readonly SectionSplit[]
  },
): Promise<void> {
  const { chapter, files, text } = input
  const inChapter = (prefix: string) =>
    files
      .filter((f) => f.path.startsWith(`${prefix}/${chapter.id}/`))
      .map((f) => ({
        name: f.path.slice(prefix.length + chapter.id.length + 2),
        data: Buffer.from(f.data),
      }))
  await addBook(db, {
    id: input.bookId,
    notebookId: input.notebookId,
    folder: '',
    chapter: chapter.id.slice(2),
    booksDir: input.booksDir,
    replace: true,
    lineUp: input.lineUp,
    splits: input.splits,
    transcription: {
      chapterFile: chapter.original.file.slice('original/'.length),
      text,
      bytes: Buffer.from(text, 'utf8'),
      figures: inChapter('assets'),
      pageImages: inChapter('flags'),
    },
  })
}

/**
 * Applies (or with `splits: []`, clears) custom section splits on an existing book chapter
 * that has no `##` headings. Writes only that chapter's section files and `book.yaml` through
 * `sources/books.ts`, preserves existing block ids (so asides, annotations and flags stay
 * attached), and re-indexes the chapter's files.
 */
export async function splitBookChapter(
  db: DatabaseSync,
  input: {
    bookId: string
    chapter: string
    splits: readonly SectionSplit[]
    booksDir: string
  },
): Promise<{ chapter: string; sections: BookSectionDto[] }> {
  const record = getSource(db, input.bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${input.bookId}`)
  const source = await loadSource(db, input.bookId)
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  const chapterId = input.chapter.startsWith('ch') ? input.chapter : `ch${input.chapter}`
  const chapter = meta.chapters.find((c) => c.id === chapterId)
  if (!chapter) throw new Error(`No chapter ${chapterId} in ${input.bookId}`)
  const files = await readBookFiles(record.rootPath)
  const originalFile = files.find((f) => f.path === chapter.original.file)
  if (!originalFile) throw new Error(`${chapter.original.file} is missing from ${input.bookId}`)
  const original = Buffer.from(originalFile.data).toString('utf8')
  const origBlocks = assignBlockIds(chapter.id, scanBlocks(splitLines(original)))
  if (chapterHasSectionHeadings(origBlocks)) {
    throw new Error(
      `${chapter.id} already has ## headings; section splits are only for chapters without ## headings`,
    )
  }

  // Map current reading-copy block ids (which may come from earlier edits/reuse) to the
  // freshly-assigned ids in `original`, since reading-copy and original blocks correspond 1-to-1.
  const currentBlocks: FileBlock[] = []
  for (const file of [chapter.front, ...chapter.sections.map((s) => s.file)]) {
    currentBlocks.push(...fileBlocks(await source.read(file)))
  }
  const currentToOriginal = new Map<string, string>()
  if (currentBlocks.length === origBlocks.length) {
    currentBlocks.forEach((cb, i) => {
      const ob = origBlocks[i]
      if (ob) currentToOriginal.set(cb.id, ob.id)
    })
  }
  const mappedSplits: SectionSplit[] = input.splits.map((s) => ({
    block: currentToOriginal.get(s.block) ?? s.block,
    title: s.title,
  }))

  await writeChapterText(db, {
    bookId: input.bookId,
    notebookId: record.notebookId,
    chapter,
    files,
    booksDir: input.booksDir,
    text: original,
    splits: mappedSplits,
  })
  const updated = await readBook(await loadSource(db, input.bookId))
  const updatedChapter = updated.chapters.find((c) => c.id === chapterId)
  if (!updatedChapter) throw new Error(`No chapter ${chapterId} in ${input.bookId}`)
  return { chapter: chapterId, sections: updatedChapter.sections }
}

/**
 * Undoes a person's fix: its text goes back to what the extraction wrote, the fix is no longer
 * replayed, and flags it closed open again where their block reads as it did when flagged. A
 * join comes apart this way too; the upper block keeps its id.
 */
export async function undoOverride(
  db: DatabaseSync,
  input: { bookId: string; overrideId: string; booksDir: string },
): Promise<{ blockIds: string[] }> {
  const fix = listOverrides(db, input.bookId).find((o) => o.id === input.overrideId)
  if (!fix) throw new Error(`No fix ${input.overrideId} in ${input.bookId}`)
  const record = getSource(db, input.bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${input.bookId}`)
  const meta = parseBookMeta(await (await loadSource(db, input.bookId)).read(BOOK_META_FILE))
  const chapter = meta.chapters.find((c) => c.id === fix.chapter)
  if (!chapter) throw new Error(`No chapter ${fix.chapter} in ${input.bookId}`)
  const files = await readBookFiles(record.rootPath)
  const originalFile = files.find((f) => f.path === chapter.original.file)
  if (!originalFile) throw new Error(`${chapter.original.file} is missing from ${input.bookId}`)
  const original = Buffer.from(originalFile.data).toString('utf8')
  const at = findLines(original, fix.newText, 0)
  if (at < 0) throw new Error("The fixed text has changed since, so the fix can't be undone")
  const text = original.slice(0, at) + fix.oldText + original.slice(at + fix.newText.length)
  const first = scanBlocks(splitLines(fix.oldText))[0]
  await writeChapterText(db, {
    bookId: input.bookId,
    notebookId: record.notebookId,
    chapter,
    files,
    booksDir: input.booksDir,
    text,
    lineUp: first ? { rehash: { id: fix.blockId, hash: blockHash(first.text) } } : undefined,
  })
  db.prepare('DELETE FROM book_overrides WHERE id = ?').run(fix.id)

  const after = [...(await bookBlocks(await loadSource(db, input.bookId))).values()].filter(
    (b) => b.chapter === chapter.id,
  )
  reopenFixedFlags(db, input.bookId, chapter.id, after)
  const kept = after.find((b) => b.id === fix.blockId)
  if (kept) repinAsides(db, input.bookId, kept.id, kept.hash)
  return { blockIds: kept ? [kept.id] : [] }
}

/**
 * Where a block joined into the one above it starts in `original`, and what stands between them:
 * only page markers, anchors and blank lines may, which the join keeps (trimmed of blank lines).
 */
export function joinSpan(place: Pick<BlockPlace, 'original' | 'at' | 'above'>): {
  id: string
  at: number
  between: string
  page: number | null
} {
  const above = place.above
  if (!above) throw new Error('There is no block above this one in its section to join')
  if (above.heading) throw new Error("A block can't be joined into a heading")
  if (/^!\[[^\]]*\]\([^)]*\)$/.test(above.text)) {
    throw new Error("A block can't be joined into a figure")
  }
  const gapStart = above.at + above.text.length
  if (gapStart > place.at) throw new Error("The block above isn't in front of this one")
  const gap = place.original.slice(gapStart, place.at)
  if (!gap.split('\n').every(isUnmarked)) {
    throw new Error('Only page breaks may stand between blocks that are joined')
  }
  return {
    id: above.id,
    at: above.at,
    between: gap.replace(/^\s+|\s+$/g, ''),
    page: pageOf(place.original, above.at),
  }
}

/** The PDF page (full-pdf-page) of the page marker above an offset, if there is one. */
function pageOf(text: string, offset: number): number | null {
  const before = text.slice(0, offset)
  const matches = [...before.matchAll(/full-pdf-page:\s*(\d+)/g)]
  const last = matches.at(-1)?.[1]
  return last ? Number(last) : null
}

/**
 * Asides and annotations on a block joined into another move to the joined block, as its text
 * now stands.
 */
function moveNotes(db: DatabaseSync, bookId: string, from: string, to: string, hash: string): void {
  const rows = db
    .prepare('SELECT id, block_id, cites_json FROM asides WHERE book_id = ?')
    .all(bookId)
  const update = db.prepare('UPDATE asides SET block_id = ?, cites_json = ? WHERE id = ?')
  for (const row of rows) {
    const id = typeof row.id === 'string' ? row.id : ''
    const blockId = typeof row.block_id === 'string' ? row.block_id : ''
    const json = typeof row.cites_json === 'string' ? row.cites_json : '[]'
    const cites = z
      .array(z.object({ ref: z.string(), hash: z.string() }).loose())
      .parse(JSON.parse(json))
    const old = `${bookId}:`
    let changed = blockId === from
    const next = cites.map((c) => {
      if (c.ref.startsWith(old) && c.ref.endsWith(`#${from}`)) {
        changed = true
        return { ...c, ref: `${c.ref.slice(0, -from.length)}${to}`, hash }
      }
      return c
    })
    if (changed) update.run(blockId === from ? to : blockId, JSON.stringify(next), id)
  }
  db.prepare(
    'UPDATE annotations SET block_id = ?, block_hash = ? WHERE source_id = ? AND block_id = ?',
  ).run(to, hash, bookId, from)
}

/** Asides citing a block take its new text as the text they were written against. */
function repinAsides(db: DatabaseSync, bookId: string, blockId: string, hash: string): void {
  const rows = db.prepare('SELECT id, cites_json FROM asides WHERE book_id = ?').all(bookId)
  const update = db.prepare('UPDATE asides SET cites_json = ? WHERE id = ?')
  for (const row of rows) {
    const id = typeof row.id === 'string' ? row.id : ''
    const json = typeof row.cites_json === 'string' ? row.cites_json : '[]'
    const cites = z
      .array(z.object({ ref: z.string(), hash: z.string() }).loose())
      .parse(JSON.parse(json))
    let changed = false
    const next = cites.map((c) => {
      if (c.ref.startsWith(`${bookId}:`) && c.ref.endsWith(`#${blockId}`) && c.hash !== hash) {
        changed = true
        return { ...c, hash }
      }
      return c
    })
    if (changed) update.run(JSON.stringify(next), id)
  }
}
