import type { DatabaseSync } from 'node:sqlite'
import { cardsPerFile, type SectionCards } from '@corvus/shared/artifacts'
import {
  type BookChapterDto,
  type BookDto,
  type BookTermDto,
  isConfirmingTerm,
  isShakyTerm,
  type ReadingProgressDto,
} from '@corvus/shared/books'
import type { ReadingContext } from '@corvus/shared/chat'
import { bookPassageCards } from '../artifacts/passage-cards.ts'
import { listArtifacts } from '../artifacts/store.ts'
import { bookProgress, listAnnotations, listTags } from '../books/annotations.ts'
import { listAsides } from '../books/asides.ts'
import { bookBlocks, readBook } from '../books/meta.ts'
import { bookFinishBy, planDayIn, planLine, planStatus } from '../books/plans.ts'
import { bookRecalls, dueRecalls } from '../books/recalls.ts'
import { fileBlocks } from '../books/split.ts'
import { bookTerms } from '../books/terms.ts'
import { dateIn, type LearnerZone } from '../learner-time.ts'
import type { Source } from '../sources/types.ts'
import { chapterStudyLog } from './study-log.ts'

const EXCERPT = 160

function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function pagesNote(pages: string | null): string {
  if (!pages) return ''
  return pages.includes('–') ? ` · pp. ${pages}` : ` · p. ${pages}`
}

function lastRead(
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

const MAX_DUE_RECALLS = 3

function dueRecallLine(db: DatabaseSync, source: Source, book: BookDto, now: Date): string | null {
  const due = dueRecalls(bookRecalls(db, source.id), now)
  if (due.length === 0) return null
  const titles = new Map(book.chapters.flatMap((c) => c.sections.map((s) => [s.file, s.title])))
  const shown = due
    .slice(0, MAX_DUE_RECALLS)
    .map((r) => `"${titles.get(r.file) ?? r.file}" (${source.id}:${r.file}, last ${r.outcome})`)
  const more = due.length > MAX_DUE_RECALLS ? `, and ${due.length - MAX_DUE_RECALLS} more` : ''
  return `Due for recall again: ${shown.join(', ')}${more}.`
}

export async function bookDigest(
  db: DatabaseSync,
  notebookId: string,
  source: Source,
  now: Date = new Date(),
  zone: LearnerZone = null,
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
    const recall = dueRecallLine(db, source, book, now)
    if (recall) lines.push(recall)
    const terms = bookTerms(db, source.id)
    if (terms.length > 0) {
      const shaky = terms.filter(isShakyTerm)
      const note =
        shaky.length > 0
          ? ` Muddled or missed when last tested: ${shaky.map((t) => t.term).join(', ')}.`
          : ''
      lines.push(
        `${counted(terms.length, 'key term')} saved in the learner's glossary; book_toc with a chapter lists that chapter's with definitions.${note}`,
      )
    }
    const finishBy = bookFinishBy(db, source.id)
    if (finishBy) {
      const day = planDayIn(now, zone)
      lines.push(planLine(planStatus(db, book, finishBy, day), day.date))
    }
    lines.push("For chapters and sections with their refs, call book_toc; don't read book.yaml.")
    return lines.join('\n')
  } catch {
    return `## ${source.id} (book)\nA book Corvus keeps; book_toc lists its chapters.`
  }
}

export async function bookSummary(db: DatabaseSync, source: Source): Promise<string | null> {
  try {
    const book = await readBook(source)
    const last = lastRead(book, bookProgress(db, source.id))
    return `  "${book.title}", ${counted(book.chapters.length, 'chapter')}${last ? `; last read ${last.chapter.id} "${last.title}"` : ''}`
  } catch {
    return null
  }
}

async function bookCards(
  db: DatabaseSync,
  notebookId: string,
  source: Source,
): Promise<Map<string, SectionCards>> {
  if (!listArtifacts(db, notebookId).some((a) => a.kind === 'flashcards')) return new Map()
  const cards = await bookPassageCards(db, notebookId, source.id, {
    blocks: await bookBlocks(source),
    read: (file) => source.read(file),
  })
  return cardsPerFile(cards)
}

function cardsNote(counts: SectionCards | undefined): string {
  if (!counts) return ''
  return ` · ${counted(counts.cards, 'card')}${counts.due > 0 ? ` (${counts.due} due)` : ''}`
}

export async function bookToc(
  db: DatabaseSync,
  notebookId: string,
  source: Source,
  chapterId?: string,
  zone: LearnerZone = null,
): Promise<string> {
  const book = await readBook(source)
  const progress = bookProgress(db, source.id)
  const cards = await bookCards(db, notebookId, source)
  const terms = bookTerms(db, source.id)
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
      const carded = c.sections.filter((s) => cards.has(s.file)).length
      const covered = carded > 0 ? ` · cards on ${carded}/${c.sections.length}` : ''
      const termed = terms.filter((t) => t.chapter === c.id)
      const shaky = termed.filter(isShakyTerm).length
      const glossary =
        termed.length > 0
          ? ` · ${counted(termed.length, 'key term')}${shaky > 0 ? ` (${shaky} shaky)` : ''}`
          : ''
      lines.push(
        `- ${c.id}: ${c.title}${pagesNote(c.pages)} · ${counted(c.sections.length, 'section')}${read}${covered}${glossary}`,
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
  const recalls = new Map(bookRecalls(db, source.id).map((r) => [r.file, r]))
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
    const recall = recalls.get(s.file)
    const recalled = recall
      ? ` · recalled ${dateIn(new Date(recall.recalledAt), zone)}: ${recall.outcome}, due again ${dateIn(new Date(recall.dueAt), zone)}`
      : ''
    lines.push(
      `${i + 1}. ${source.id}:${s.file} — ${s.title}${pagesNote(s.pages)}` +
        `${count(mine, "learner's mark", "learner's marks")}${count(theirs, 'aside', 'asides')}` +
        `${cardsNote(cards.get(s.file))}${seen}${recalled}`,
    )
  }
  const carded = chapter.sections.filter((s) => cards.has(s.file)).length
  lines.push(
    '',
    carded === 0
      ? 'No flashcard cites this chapter yet.'
      : carded === chapter.sections.length
        ? 'Flashcards cite every section.'
        : `Flashcards cite ${carded} of ${counted(chapter.sections.length, 'section')}; the others have none.`,
    '',
    ...chapterTermLines(source.id, chapter, terms),
  )
  return lines.join('\n')
}

function chapterTermLines(
  sourceId: string,
  chapter: BookChapterDto,
  terms: readonly BookTermDto[],
): string[] {
  const order = new Map(chapter.sections.map((s, i) => [s.file, i]))
  const here = terms
    .filter((t) => t.chapter === chapter.id)
    .sort((a, b) => (order.get(a.file) ?? -1) - (order.get(b.file) ?? -1))
  if (here.length === 0) return ['No key terms saved for this chapter yet.']
  return [
    "Key terms in the learner's glossary for this chapter, in section order (use these words as defined):",
    ...here.map(
      (t) => `- ${t.term} (${sourceId}:${t.file}#${t.block}): ${t.definition}${graspNote(t.grasp)}`,
    ),
  ]
}

function graspNote(grasp: BookTermDto['grasp']): string {
  if (!grasp) return ''
  const slipped = grasp.slipped > 0 ? `, slipped ${grasp.slipped} of ${grasp.tested}` : ''
  const since =
    grasp.last === 'knew' && grasp.slipped > 0
      ? `; known ${counted(grasp.streak, 'time')} in a row since, ${isConfirmingTerm({ grasp }) ? 'coming back to check it stuck' : 'settled'}`
      : ''
  return ` [${grasp.last} when last tested${slipped}${since}]`
}

function excerpt(text: string): string {
  const flat = text
    .replace(/^#+\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length > EXCERPT ? `${flat.slice(0, EXCERPT - 1).trimEnd()}…` : flat
}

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
