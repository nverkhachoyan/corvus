import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { stringify as stringifyYaml } from 'yaml'
import type { BookFile } from '../sources/index.ts'
import { BOOK_META_FILE, type BookMeta } from './meta.ts'
import {
  markBlocks,
  reuseBlockIds,
  type SectionSplit,
  type SplitChapter,
  splitChapter,
  splitLines,
  stripMarkers,
} from './split.ts'
import type { Transcription } from './transcription.ts'

/** Image link targets: `![alt](target)`. */
const IMAGE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

export type BuiltBook = {
  files: BookFile[]
  meta: BookMeta
  split: SplitChapter
  errors: string[]
  /** Block ids kept from the chapter as it was. */
  kept: number
}

/**
 * The files of a new book with one chapter, and the problems that keep it from being written:
 * the reading copy must join back to the original byte for byte, every block id must be unique
 * and every figure must resolve inside the book.
 */
export function buildBook(input: {
  chapter: string
  transcription: Transcription
  title: string
  author: string
  origin: NonNullable<BookMeta['origin']>
  /** The PDF it was extracted from, kept in `original/`. */
  pdf?: { file: string; data: Buffer }
  /** The chapter's blocks as they were, by section slug, to keep their ids (--replace). */
  previous?: ReadonlyMap<string, readonly { id: string; hash: string }[]>
  /** Agent-chosen section splits for a chapter without `##` headings. */
  splits?: readonly SectionSplit[]
}): BuiltBook {
  const chapterId = `ch${input.chapter}`
  const { transcription: t } = input
  const split = splitChapter(chapterId, t.text, input.splits)
  const kept = input.previous ? reuseBlockIds(chapterId, split, input.previous) : 0
  const lines = splitLines(t.text)
  const errors: string[] = []

  const front = { path: `${chapterId}/00-front.md`, text: markBlocks(lines, split.front) }
  const sections = split.sections.map((s, i) => ({
    part: s,
    path: `${chapterId}/${String(i + 1).padStart(2, '0')}-${s.slug}.md`,
    text: markBlocks(lines, s),
  }))
  const original = `original/${t.chapterFile}`

  const joined = [front, ...sections].map((f) => stripMarkers(f.text)).join('')
  if (!Buffer.from(joined, 'utf8').equals(t.bytes)) {
    errors.push(`The reading copy doesn't join back to ${t.chapterFile} byte for byte`)
  }
  const ids = [split.front, ...split.sections].flatMap((p) => p.blocks.map((b) => b.id))
  if (new Set(ids).size !== ids.length) errors.push('Two blocks have the same id')
  if (split.sections.length === 0)
    errors.push(`${t.chapterFile} has no text after its title and contents`)

  const figurePaths = new Set(t.figures.map((f) => `assets/${chapterId}/${f.name}`))
  for (const file of [front, ...sections]) {
    for (const match of file.text.matchAll(IMAGE)) {
      const target = match[1] ?? ''
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue
      const resolved = posix.normalize(posix.join(posix.dirname(file.path), decodeURI(target)))
      if (!figurePaths.has(resolved)) {
        errors.push(`${file.path}: figure ${target} isn't in the book`)
      }
    }
  }

  const meta: BookMeta = {
    title: input.title,
    author: input.author,
    origin: input.origin,
    chapters: [
      {
        id: chapterId,
        title: split.title,
        block: split.block?.id ?? split.front.blocks[0]?.id ?? 'b000000',
        pages: split.pages,
        front: front.path,
        anchors: split.front.anchors,
        original: { file: original, sha256: createHash('sha256').update(t.bytes).digest('hex') },
        sections: sections.map((s) => ({
          file: s.path,
          slug: s.part.slug,
          title: s.part.title ?? s.part.heading?.title?.trim() ?? split.title,
          block: s.part.heading?.id ?? s.part.blocks[0]?.id ?? 'b000000',
          pages: s.part.pages,
          anchors: s.part.anchors,
          ...(s.part.generated ? { generated: true } : {}),
        })),
      },
    ],
  }

  const files: BookFile[] = [
    { path: BOOK_META_FILE, data: stringifyYaml(meta, { lineWidth: 0 }) },
    { path: original, data: t.bytes },
    { path: front.path, data: front.text },
    ...sections.map((s) => ({ path: s.path, data: s.text })),
    ...t.figures.map((f) => ({ path: `assets/${chapterId}/${f.name}`, data: f.data })),
    ...(t.pageImages ?? []).map((f) => ({ path: `flags/${chapterId}/${f.name}`, data: f.data })),
  ]
  if (input.pdf) files.push({ path: `original/${input.pdf.file}`, data: input.pdf.data })
  return { files, meta, split, errors, kept }
}
