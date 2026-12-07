/**
 * What the agent is told about a book and the learner's place in it (M17): a short digest
 * section, the outline `book_toc` prints, the marks `list_annotations` prints, and the
 * "Currently reading" header a turn from the Reader carries. All plain text, built from
 * book.yaml and the store, never from the raw front matter.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { BookChapterDto, BookDto, ReadingProgressDto } from '@corvus/shared/books'
import type { ReadingContext } from '@corvus/shared/chat'
import { bookProgress, listAnnotations, listTags } from '../books/annotations.ts'
import { listAsides } from '../books/asides.ts'
import { readBook } from '../books/meta.ts'
import { fileBlocks } from '../books/split.ts'
import type { Source } from '../sources/index.ts'
import { chapterStudyLog } from './study-log.ts'

const EXCERPT = 160

/** `1 chapter`, `22 chapters`. */
function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function pagesNote(pages: string | null): string {
  if (!pages) return ''
  return pages.includes('–') ? ` · pp. ${pages}` : ` · p. ${pages}`
}

/** Where the learner last read a book: its chapter and section, or null before any reading. */
export function lastRead(
  book: BookDto,
  progress: readonly ReadingProgressDto[],
): { chapter: BookChapterDto; title: string; file: string } | null {
  for (const p of progress) {
    const chapter = book.chapters.find((c) => c.id === p.chapter)
    const section = chapter?.sections.find((s) => s.file === p.lastFile)
    if (chapter && p.lastFile) {
      return { chapter, title: section?.title ?? p.lastFile, file: p.lastFile }
    }
  }
  return null
}

function tagSummary(db: DatabaseSync, notebookId: string, bookId: string): string | null {
  const rows = db
    .prepare(
      `SELECT value AS tag, COUNT(*) AS n FROM annotations, json_each(annotations.tags_json)
       WHERE notebook_id = ? AND source_id = ? GROUP BY value ORDER BY n DESC, value LIMIT 6`,
    )
    .all(notebookId, bookId)
  const marked = db
    .prepare('SELECT COUNT(*) AS n FROM annotations WHERE notebook_id = ? AND source_id = ?')
    .get(notebookId, bookId)
  const count = Number(marked?.n ?? 0)
  if (count === 0) return null
  const tags = rows.map((r) => `${String(r.tag)} (${Number(r.n)})`).join(', ')
  return `${count} marked ${count === 1 ? 'passage' : 'passages'}${tags ? `: ${tags}` : ''}`
}

/**
 * A book's digest section: title, author, size, where the learner last read and what they
 * tagged, then a pointer to book_toc. Kept short however long the book is.
 */
export async function bookDigest(
  db: DatabaseSync,
  notebookId: string,
  source: Source,
): Promise<string> {
  try {
    const book = await readBook(source)
    const sections = book.chapters.reduce((n, c) => n + c.sections.length, 0)
    const lines = [
      `## ${source.id} (book)`,
      `${book.title}${book.author ? `, ${book.author}` : ''}: the book itself, ${counted(book.chapters.length, 'chapter')} in ${counted(sections, 'section')} (reference role).`,
    ]
    const last = lastRead(book, bookProgress(db, source.id))
    if (last) {
      lines.push(`Last read: ${last.chapter.title}, "${last.title}" (${source.id}:${last.file}).`)
    }
    const tags = tagSummary(db, notebookId, source.id)
    if (tags) lines.push(`The learner's tags: ${tags}. list_annotations shows them.`)
    lines.push("For chapters and sections with their refs, call book_toc; don't read book.yaml.")
    return lines.join('\n')
  } catch {
    return `## ${source.id} (book)\nA book Corvus keeps; book_toc lists its chapters.`
  }
}

/** One line for the sources tool: a book's title, size and where the learner is. */
export async function bookSummary(db: DatabaseSync, source: Source): Promise<string | null> {
  try {
    const book = await readBook(source)
    const last = lastRead(book, bookProgress(db, source.id))
    return `  "${book.title}", ${counted(book.chapters.length, 'chapter')}${last ? `; last read ${last.chapter.id} "${last.title}"` : ''}`
  } catch {
    return null
  }
}

/**
 * The outline of a book (its chapters, with pages, section counts and how many the learner has
 * opened) or of one chapter (its sections, each with its ref, pages, and the learner's marks
 * and Corvus's asides on it).
 */
export async function bookToc(
  db: DatabaseSync,
  notebookId: string,
  source: Source,
  chapterId?: string,
): Promise<string> {
  const book = await readBook(source)
  const progress = bookProgress(db, source.id)
  if (!chapterId) {
    const last = lastRead(book, progress)
    const lines = [
      `${book.title}${book.author ? `, ${book.author}` : ''} (${source.id}): ${counted(book.chapters.length, 'chapter')}.`,
      last
        ? `Last read: ${last.chapter.id}, "${last.title}" (${source.id}:${last.file}).`
        : 'Not opened in the Reader yet.',
      '',
    ]
    for (const c of book.chapters) {
      const opened = progress.find((p) => p.chapter === c.id)?.opened.length ?? 0
      const read = opened > 0 ? ` · opened ${opened}/${c.sections.length}` : ''
      lines.push(
        `- ${c.id}: ${c.title}${pagesNote(c.pages)} · ${counted(c.sections.length, 'section')}${read}`,
      )
    }
    lines.push('', 'Call book_toc with a chapter id for its sections and their refs.')
    return lines.join('\n')
  }

  const chapter = book.chapters.find((c) => c.id === chapterId)
  if (!chapter) {
    throw new Error(
      `${source.id} has no chapter "${chapterId}". Chapters: ${book.chapters.map((c) => c.id).join(', ')}`,
    )
  }
  const marks = await listAnnotations(db, notebookId, { sourceId: source.id, chapter: chapter.id })
  const asides = await listAsides(db, source.id, chapter.id)
  const opened = progress.find((p) => p.chapter === chapter.id)
  const count = (n: number, one: string, many: string) =>
    n > 0 ? ` · ${n} ${n === 1 ? one : many}` : ''
  const lines = [
    `${chapter.title}${pagesNote(chapter.pages)} in ${book.title} (${source.id}).`,
    `Front matter (title, contents, opening): ${source.id}:${chapter.front}`,
    '',
  ]
  for (const [i, s] of chapter.sections.entries()) {
    const mine = marks.filter((m) => m.path === s.file).length
    const theirs = asides.filter((a) => a.file === s.file).length
    const seen = opened?.lastFile === s.file ? ' · last read' : ''
    lines.push(
      `${i + 1}. ${source.id}:${s.file} — ${s.title}${pagesNote(s.pages)}` +
        `${count(mine, "learner's mark", "learner's marks")}${count(theirs, 'aside', 'asides')}${seen}`,
    )
  }
  return lines.join('\n')
}

/** The opening of a block's text, on one line, without Markdown heading or list marks. */
function excerpt(text: string): string {
  const flat = text
    .replace(/^#+\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length > EXCERPT ? `${flat.slice(0, EXCERPT - 1).trimEnd()}…` : flat
}

/** The learner's marks, filtered, each with its block ref, section, tags, words and note. */
export async function annotationsText(
  db: DatabaseSync,
  notebookId: string,
  loadSource: (id: string) => Promise<Source>,
  filters: { sourceId?: string; tag?: string; chapter?: string; limit: number },
): Promise<string> {
  const tag = filters.tag?.trim().replace(/^#+/, '').toLowerCase()
  const marks = await listAnnotations(db, notebookId, {
    sourceId: filters.sourceId,
    chapter: filters.chapter,
    tag: tag || undefined,
  })
  if (marks.length === 0) {
    const used = listTags(db, notebookId)
      .slice(0, 12)
      .map((t) => `${t.tag} (${t.count})`)
      .join(', ')
    return `No marked passages match.${used ? ` Tags in use: ${used}.` : ' The learner has not tagged anything yet.'}`
  }
  const shown = marks.slice(0, filters.limit)
  const books = new Map<string, { book: BookDto; source: Source } | null>()
  const lines = [
    `${marks.length} marked ${marks.length === 1 ? 'passage' : 'passages'}${marks.length > shown.length ? `, first ${shown.length}` : ''}, in book order:`,
  ]
  for (const m of shown) {
    if (!books.has(m.sourceId)) {
      const source = await loadSource(m.sourceId).catch(() => null)
      const book = source ? await readBook(source).catch(() => null) : null
      books.set(m.sourceId, source && book ? { book, source } : null)
    }
    const entry = books.get(m.sourceId)
    const chapter = entry?.book.chapters.find((c) => m.path.startsWith(`${c.id}/`))
    const section = chapter?.sections.find((s) => s.file === m.path)
    const place = [chapter?.title, section?.title].filter(Boolean).join(' › ')
    const tags = m.tags.map((t) => `#${t}`).join(' ')
    lines.push(
      `- ${m.sourceId}:${m.path}#${m.block}${place ? ` (${place})` : ''}${tags ? ` ${tags}` : ''}${m.stale ? ' [passage changed since]' : ''}`,
    )
    if (m.quote) {
      lines.push(`  words marked: "${m.quote}"`)
    } else if (entry) {
      const text = await entry.source.read(m.path).catch(() => '')
      const block = fileBlocks(text).find((b) => b.id === m.block)
      if (block) lines.push(`  starts: "${excerpt(block.block.text)}"`)
    }
    if (m.note) lines.push(`  note: ${m.note.replace(/\s*\n\s*/g, ' ')}`)
  }
  return lines.join('\n')
}

/**
 * The header a turn from the Reader carries, so "this paragraph" and "what I just read" need no
 * pasting: the book, chapter and section open beside the chat. Null when the book is unknown.
 */
export async function readingHeader(
  source: Source,
  reading: ReadingContext,
  log?: { db: DatabaseSync; notebookId: string },
): Promise<string | null> {
  const book = await readBook(source).catch(() => null)
  const chapter = book?.chapters.find((c) => c.id === reading.chapter)
  if (!book || !chapter) return null
  const section = reading.section
    ? chapter.sections.find((s) => s.file === reading.section)
    : undefined
  const lines = [
    '[Currently reading in the Reader, beside this chat]',
    `Book: ${book.title} (${source.id})`,
    `Chapter: ${chapter.title} (${chapter.id})`,
  ]
  if (section) {
    lines.push(
      `Section: ${section.title}${pagesNote(section.pages)} — ${source.id}:${section.file}`,
    )
  }
  if (reading.block) {
    lines.push(`Paragraph in view: ${source.id}:${section?.file ?? chapter.front}#${reading.block}`)
  }
  const studyLog = log ? chapterStudyLog(log.db, log.notebookId, chapter.id) : null
  if (studyLog) lines.push(studyLog)
  return lines.join('\n')
}
