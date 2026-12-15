import type { DatabaseSync } from 'node:sqlite'
import {
  type AnnotationDto,
  type BookDto,
  type BookTermDto,
  isConfirmingTerm,
  type SectionRecallDto,
} from '@corvus/shared/books'
import { dateIn, type LearnerZone } from '../learner-time.ts'
import { getSource, loadSource } from '../registry.ts'
import type { Source } from '../sources/types.ts'
import { listAnnotations } from './annotations.ts'
import { readBook } from './meta.ts'
import { bookRecalls } from './recalls.ts'
import { fileBlocks } from './split.ts'
import { bookTerms } from './terms.ts'

const MAX_PASSAGE = 1200

type Place = { file: string; title: string | null }

type ChapterNotes = {
  title: string
  terms: BookTermDto[]
  places: { place: Place; notes: AnnotationDto[]; recall: SectionRecallDto | null }[]
}

/** Characters that would turn a title or term into Markdown syntax. */
function escapeInline(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\`*_[\]<>#|])/g, '\\$1')
}

function quoted(text: string): string {
  const flat = text.trim()
  const cut = flat.length > MAX_PASSAGE ? `${flat.slice(0, MAX_PASSAGE - 1).trimEnd()}…` : flat
  return cut
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')
}

function termLine(term: BookTermDto): string {
  const grasp = term.grasp
  const mark =
    grasp?.last === 'missed'
      ? ' *(missed last time)*'
      : grasp?.last === 'muddled'
        ? ' *(muddled last time)*'
        : isConfirmingTerm(term)
          ? ' *(checking it stuck)*'
          : ''
  return `- **${escapeInline(term.term)}**: ${term.definition.replace(/\s+/g, ' ').trim()}${mark}`
}

function recallLine(recall: SectionRecallDto, zone: LearnerZone): string {
  const looked = recall.peeked ? ', looked back' : ''
  const gaps = recall.gaps.replace(/\s+/g, ' ').trim()
  const missing = gaps ? ` Couldn't recall: ${gaps}` : ''
  return `*Last recall, ${dateIn(new Date(recall.recalledAt), zone)}: ${recall.outcome}${looked}.${missing}*`
}

async function passageText(
  source: Source,
  cache: Map<string, Map<string, string>>,
  note: AnnotationDto,
): Promise<string | null> {
  if (note.quote) return note.quote
  let blocks = cache.get(note.path)
  if (!blocks) {
    const text = await source.read(note.path).catch(() => '')
    blocks = new Map(fileBlocks(text).map((b) => [b.id, b.block.text]))
    cache.set(note.path, blocks)
  }
  return blocks.get(note.block) ?? null
}

async function noteMarkdown(
  source: Source,
  cache: Map<string, Map<string, string>>,
  note: AnnotationDto,
): Promise<string> {
  const parts: string[] = []
  const passage = await passageText(source, cache, note)
  if (passage) parts.push(quoted(passage))
  if (note.stale) parts.push('*The passage changed after you marked it.*')
  if (note.tags.length > 0) parts.push(note.tags.map((t) => `#${t}`).join(' '))
  if (note.note.trim()) parts.push(note.note.trim())
  return parts.join('\n\n')
}

function chaptersOf(
  book: BookDto,
  notes: readonly AnnotationDto[],
  terms: readonly BookTermDto[],
  recalls: readonly SectionRecallDto[],
): { chapters: ChapterNotes[]; elsewhere: AnnotationDto[] } {
  const placeOf = new Map<string, { chapter: ChapterNotes; place: Place }>()
  const sectionOrder = new Map<string, number>()
  const chapters = book.chapters.map((c) => {
    const chapter: ChapterNotes = { title: c.title, terms: [], places: [] }
    for (const place of [
      { file: c.front, title: null },
      ...c.sections.map((s) => ({ file: s.file, title: s.title })),
    ]) {
      sectionOrder.set(place.file, sectionOrder.size)
      placeOf.set(place.file, { chapter, place })
    }
    return chapter
  })
  const entry = (file: string) => {
    const found = placeOf.get(file)
    if (!found) return null
    let row = found.chapter.places.find((p) => p.place.file === file)
    if (!row) {
      row = { place: found.place, notes: [], recall: null }
      found.chapter.places.push(row)
    }
    return row
  }
  const elsewhere: AnnotationDto[] = []
  for (const note of notes) {
    const row = entry(note.path)
    if (row) row.notes.push(note)
    else elsewhere.push(note)
  }
  for (const recall of recalls) {
    const row = entry(recall.file)
    if (row) row.recall = recall
  }
  const rank = (file: string) => sectionOrder.get(file) ?? Number.MAX_SAFE_INTEGER
  for (const term of [...terms].sort((a, b) => rank(a.file) - rank(b.file))) {
    placeOf.get(term.file)?.chapter.terms.push(term)
  }
  for (const chapter of chapters)
    chapter.places.sort((a, b) => rank(a.place.file) - rank(b.place.file))
  return {
    chapters: chapters.filter((c) => c.terms.length > 0 || c.places.length > 0),
    elsewhere,
  }
}

/**
 * The learner's study notes for one book as Markdown, chapter by chapter in book order: key
 * terms, their notes on paragraphs (with the words they marked, or the paragraph), and what the
 * last recall of each section left out. With `tag`, only the notes carrying that tag.
 */
export async function bookStudyNotes(
  db: DatabaseSync,
  notebookId: string,
  bookId: string,
  options: { tag?: string; zone: LearnerZone },
): Promise<string> {
  const record = getSource(db, bookId)
  if (record?.kind !== 'book' || record.notebookId !== notebookId) {
    throw new Error(`Unknown book: ${bookId}`)
  }
  const source = await loadSource(db, bookId)
  const book = await readBook(source)
  const tag = options.tag?.trim().replace(/^#+/, '').toLowerCase() || undefined
  const notes = await listAnnotations(db, notebookId, { sourceId: bookId, tag })
  const terms = tag ? [] : bookTerms(db, bookId)
  const recalls = tag ? [] : bookRecalls(db, bookId)

  const title = `# ${escapeInline(book.title)}`
  const byline = book.author.trim() ? `\n\n${escapeInline(book.author)}` : ''
  if (notes.length === 0 && terms.length === 0 && recalls.length === 0) {
    const none = tag
      ? `No notes tagged #${tag} in this book yet.`
      : 'No notes, key terms or recalls for this book yet.'
    return `${title}${byline}\n\n${none}\n`
  }

  const { chapters, elsewhere } = chaptersOf(book, notes, terms, recalls)
  const cache = new Map<string, Map<string, string>>()
  const out = [
    `${title}${byline}`,
    tag ? `Study notes tagged #${tag}, from Corvus.` : 'Study notes from Corvus.',
  ]
  for (const chapter of chapters) {
    out.push(`## ${escapeInline(chapter.title)}`)
    if (chapter.terms.length > 0) {
      out.push('**Key terms**', chapter.terms.map(termLine).join('\n'))
    }
    for (const { place, notes: placed, recall } of chapter.places) {
      if (place.title) out.push(`### ${escapeInline(place.title)}`)
      for (const note of placed) out.push(await noteMarkdown(source, cache, note))
      if (recall) out.push(recallLine(recall, options.zone))
    }
  }
  if (elsewhere.length > 0) {
    out.push('## Notes on passages no longer in the book')
    for (const note of elsewhere) out.push(await noteMarkdown(source, cache, note))
  }
  return `${out.join('\n\n')}\n`
}
