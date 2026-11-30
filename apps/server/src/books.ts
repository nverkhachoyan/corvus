/**
 * Books Corvus keeps (ADR-0013). A chapter transcription is split at its `##` headings into a
 * reading copy, never rewritten. Each top-level block gets a marker line, `<!-- b:7f3a2c -->`,
 * naming it for asides. Removing the markers and joining the files gives back the original byte
 * for byte, and `addBook` checks that before it writes anything.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { BookDto } from '@corvus/shared'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { z } from 'zod'
import { type IndexStats, indexSource } from './index/index.ts'
import { addSource, getSource } from './registry.ts'
import { type BookFile, type Source, writeBook } from './sources/index.ts'

export const BOOK_META_FILE = 'book.yaml'

// ---------------------------------------------------------------------------------------------
// book.yaml

const sectionSchema = z.object({
  file: z.string().regex(/^ch\d+\/\d+-[a-z0-9-]+\.md$/, 'a section is ch<NN>/<NN>-<slug>.md'),
  slug: z.string().min(1),
  title: z.string().min(1),
  block: z.string().regex(/^b[0-9a-f]{6,}$/),
  pages: z.string().nullish(),
  anchors: z.array(z.string()).default([]),
})

const chapterSchema = z.object({
  id: z.string().regex(/^ch\d+$/),
  title: z.string().min(1),
  block: z.string().regex(/^b[0-9a-f]{6,}$/),
  pages: z.string().nullish(),
  front: z.string().min(1),
  original: z.object({ file: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  sections: z.array(sectionSchema).min(1),
})

export const bookMetaSchema = z.object({
  title: z.string().min(1),
  author: z.string().min(1),
  origin: z.object({ kind: z.string().min(1), folder: z.string().nullish() }).nullish(),
  chapters: z.array(chapterSchema).min(1),
})

export type BookMeta = z.infer<typeof bookMetaSchema>

/** Parses `book.yaml`, or throws with the first problem in it. */
export function parseBookMeta(text: string): BookMeta {
  let value: unknown
  try {
    value = parseYaml(text)
  } catch (err) {
    throw new Error(`${BOOK_META_FILE}: ${err instanceof Error ? err.message : String(err)}`)
  }
  const result = bookMetaSchema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(
      `${BOOK_META_FILE}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'invalid'}`.trim(),
    )
  }
  return result.data
}

/** A book source as the reader sees it, read from its `book.yaml`. */
export async function readBook(source: Source): Promise<BookDto> {
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  return {
    id: source.id,
    title: meta.title,
    author: meta.author,
    chapters: meta.chapters.map((c) => ({
      id: c.id,
      title: c.title,
      block: c.block,
      pages: c.pages ?? null,
      front: c.front,
      sections: c.sections.map((s) => ({
        file: s.file,
        slug: s.slug,
        title: s.title,
        block: s.block,
        pages: s.pages ?? null,
        anchors: s.anchors,
      })),
    })),
  }
}

// ---------------------------------------------------------------------------------------------
// Splitting a chapter into blocks and sections

export type BlockKind = 'heading' | 'code' | 'list' | 'quote' | 'other'

/** A top-level Markdown block of the transcription, by its lines (0-based, end exclusive). */
export type Block = {
  start: number
  end: number
  kind: BlockKind
  /** For headings: the `#` count and the heading's text. */
  level: number | null
  title: string | null
  /** The block's lines as written. */
  text: string
}

/** A block with its id and the hash of its normalized text. */
export type MarkedBlock = Block & { id: string; hash: string }

export type ChapterPart = {
  /** Lines of the transcription it holds (0-based, end exclusive). */
  start: number
  end: number
  text: string
  /** The `##` heading that opens a section; null for the front matter. */
  heading: MarkedBlock | null
  slug: string
  blocks: MarkedBlock[]
  /** `<a id>` anchors in it, in order. */
  anchors: string[]
  /** Printed pages it covers, from the page markers, e.g. `248–250`. */
  pages: string | null
}

export type SplitChapter = {
  title: string
  /** The `#` heading's block, which names the chapter. */
  block: MarkedBlock | null
  pages: string | null
  front: ChapterPart
  sections: ChapterPart[]
}

const BLANK = /^\s*$/
const ANCHOR = /^<a id="([^"]+)"><\/a>\s*$/
const COMMENT = /^<!--.*-->\s*$/
const PAGE = /book-page:\s*(\d+)/
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/
const QUOTE = /^ {0,3}>/
const MARKER = /^<!-- b:([0-9a-f]{6,}) -->$/

/** Lines with their line endings, so joining them gives the text back exactly. */
export function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

const bare = (line: string): string => line.replace(/\r?\n$/, '')

/** A line that is part of no block: blank, an `<a id>` anchor or the transcription's comment. */
function isUnmarked(line: string): boolean {
  const l = bare(line)
  return BLANK.test(l) || ANCHOR.test(l) || COMMENT.test(l)
}

/**
 * The top-level blocks of a transcription. A line-based reading of CommonMark that is enough for
 * the transcriptions: blocks are separated by blank lines, a heading is one line, a fenced code
 * block runs to its closing fence, and a list runs on across blank lines while the next line is
 * another item or indented. Anchors, comments and blank lines belong to no block.
 */
export function scanBlocks(lines: readonly string[]): Block[] {
  const blocks: Block[] = []
  let i = 0
  const push = (start: number, end: number, kind: BlockKind, heading?: RegExpExecArray) => {
    blocks.push({
      start,
      end,
      kind,
      level: heading?.[1]?.length ?? null,
      title: heading?.[2] ?? null,
      text: lines.slice(start, end).join(''),
    })
  }
  while (i < lines.length) {
    const line = bare(lines[i] ?? '')
    if (isUnmarked(lines[i] ?? '')) {
      i++
      continue
    }
    const start = i
    const heading = HEADING.exec(line)
    if (heading) {
      push(start, i + 1, 'heading', heading)
      i++
      continue
    }
    const fence = FENCE.exec(line)?.[1]
    if (fence) {
      i++
      while (i < lines.length) {
        const close = FENCE.exec(bare(lines[i] ?? ''))?.[1]
        i++
        if (close && close[0] === fence[0] && close.length >= fence.length) break
      }
      push(start, i, 'code')
      continue
    }
    if (LIST_ITEM.test(line)) {
      i++
      while (i < lines.length) {
        const l = bare(lines[i] ?? '')
        if (!BLANK.test(l)) {
          i++
          continue
        }
        // A blank line: the list goes on if the next non-blank line is an item or indented.
        let j = i
        while (j < lines.length && BLANK.test(bare(lines[j] ?? ''))) j++
        const next = bare(lines[j] ?? '')
        if (j < lines.length && (LIST_ITEM.test(next) || /^ {2,}\S/.test(next))) {
          i = j
          continue
        }
        break
      }
      push(start, i, 'list')
      continue
    }
    const kind: BlockKind = QUOTE.test(line) ? 'quote' : 'other'
    i++
    while (i < lines.length) {
      const l = bare(lines[i] ?? '')
      if (BLANK.test(l) || HEADING.test(l) || FENCE.test(l)) break
      i++
    }
    push(start, i, kind)
  }
  return blocks
}

/** A block's text with runs of whitespace made one space, for hashing. */
export function normalizeBlock(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The hash of a block's normalized text, stored with citations to see when it changes. */
export function blockHash(text: string): string {
  return sha256(normalizeBlock(text)).slice(0, 16)
}

/**
 * Ids for a chapter's blocks: `b` plus the first six hex digits of sha256(chapter id, normalized
 * text, how many times that text came before in the chapter), lengthened while two collide.
 */
export function assignBlockIds(chapterId: string, blocks: readonly Block[]): MarkedBlock[] {
  const seen = new Map<string, number>()
  const digests = blocks.map((b) => {
    const text = normalizeBlock(b.text)
    const n = seen.get(text) ?? 0
    seen.set(text, n + 1)
    return sha256(`${chapterId}\n${text}\n${n}`)
  })
  let length = 6
  while (length < 64 && new Set(digests.map((d) => d.slice(0, length))).size < digests.length) {
    length++
  }
  return blocks.map((b, i) => ({
    ...b,
    id: `b${(digests[i] ?? '').slice(0, length)}`,
    hash: blockHash(b.text),
  }))
}

/** `my heading’s text` → `my-heading-s-text`, as the transcription names its anchors. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function pageRange(first: number | null, last: number | null): string | null {
  if (first === null) return null
  return last === null || last === first ? String(first) : `${first}–${last}`
}

/**
 * Splits a chapter at its `##` headings. A section starts at the anchors, page markers and blank
 * lines directly above its heading, so it opens with its own anchor and page number. Everything
 * before the first section (the title, the source note, the contents and the chapter's opening
 * paragraphs) is the front matter. A `## Contents` heading doesn't start a section.
 */
export function splitChapter(chapterId: string, text: string): SplitChapter {
  const lines = splitLines(text)
  const blocks = assignBlockIds(chapterId, scanBlocks(lines))

  const starts: { line: number; heading: MarkedBlock }[] = []
  let previousEnd = 0
  for (const block of blocks) {
    if (block.level === 2 && block.title?.trim().toLowerCase() !== 'contents') {
      let line = block.start
      while (line > previousEnd && isUnmarked(lines[line - 1] ?? '')) line--
      // Blank lines stay with the part before, so a section opens on its anchor.
      while (line < block.start && BLANK.test(bare(lines[line] ?? ''))) line++
      starts.push({ line, heading: block })
    }
    previousEnd = block.end
  }

  // The page in effect at each line, for a section that starts mid-page.
  const pageAt: (number | null)[] = []
  let page: number | null = null
  lines.forEach((line, i) => {
    const l = bare(line)
    const match = COMMENT.test(l) ? PAGE.exec(l) : null
    if (match?.[1]) page = Number(match[1])
    pageAt[i] = page
  })

  const part = (start: number, end: number, heading: MarkedBlock | null): ChapterPart => {
    const partLines = lines.slice(start, end)
    const anchors: string[] = []
    const pages: number[] = []
    for (const line of partLines) {
      const l = bare(line)
      const anchor = ANCHOR.exec(l)?.[1]
      if (anchor) anchors.push(anchor)
      const p = COMMENT.test(l) ? PAGE.exec(l)?.[1] : undefined
      if (p) pages.push(Number(p))
    }
    // The lines above the first block: a section's own anchor and opening page marker.
    const lead = partLines.slice(
      0,
      Math.max(
        0,
        partLines.findIndex((l) => !isUnmarked(l)),
      ),
    )
    const leadPage = lead.map((l) => (COMMENT.test(bare(l)) ? PAGE.exec(bare(l))?.[1] : undefined))
    const opening = leadPage.find((p) => p !== undefined)
    const first = opening ? Number(opening) : start > 0 ? (pageAt[start - 1] ?? null) : null
    const last = pages.length > 0 ? (pages[pages.length - 1] ?? null) : first
    const own = lead
      .map((l) => ANCHOR.exec(bare(l))?.[1])
      .filter((a): a is string => a !== undefined && !a.startsWith('book-page-'))
      .at(-1)
    return {
      start,
      end,
      text: partLines.join(''),
      heading,
      slug: heading ? (own ?? slugify(heading.title ?? '')) : 'front',
      blocks: blocks.filter((b) => b.start >= start && b.end <= end),
      anchors,
      pages: pageRange(first, last),
    }
  }

  const frontEnd = starts[0]?.line ?? lines.length
  const front = part(0, frontEnd, null)
  const sections = starts.map((s, i) =>
    part(s.line, starts[i + 1]?.line ?? lines.length, s.heading),
  )
  const title = blocks.find((b) => b.level === 1)
  const firstPage = pageAt.find((p) => p !== null) ?? null
  const lastPage = [...pageAt].reverse().find((p) => p !== null) ?? null
  return {
    title: title?.title?.trim() ?? chapterId,
    block: title ?? null,
    pages: pageRange(firstPage, lastPage),
    front,
    sections,
  }
}

/** A part's text with a marker line directly above each of its blocks. */
export function markBlocks(lines: readonly string[], part: ChapterPart): string {
  const at = new Map(part.blocks.map((b) => [b.start, b.id]))
  let out = ''
  for (let i = part.start; i < part.end; i++) {
    const id = at.get(i)
    if (id) out += `<!-- b:${id.slice(1)} -->\n`
    out += lines[i] ?? ''
  }
  return out
}

/** A reading copy without its marker lines. */
export function stripMarkers(text: string): string {
  return splitLines(text)
    .filter((line) => !MARKER.test(bare(line)))
    .join('')
}

// ---------------------------------------------------------------------------------------------
// Adding a book from a transcription folder

/** The transcription folder's layout: `chapters/NN-*.md` and `assets/chNN/`. */
export type Transcription = {
  chapterFile: string
  text: string
  bytes: Buffer
  figures: { name: string; data: Buffer }[]
}

export async function readTranscription(folder: string, chapter: string): Promise<Transcription> {
  const chaptersDir = join(folder, 'chapters')
  const names = (await readdir(chaptersDir)).filter(
    (n) => n.startsWith(`${chapter}-`) && n.endsWith('.md'),
  )
  if (names.length !== 1 || !names[0]) {
    throw new Error(
      names.length === 0
        ? `No chapter ${chapter} in ${chaptersDir}`
        : `More than one chapter ${chapter} in ${chaptersDir}: ${names.join(', ')}`,
    )
  }
  const chapterFile = names[0]
  const bytes = await readFile(join(chaptersDir, chapterFile))
  const text = bytes.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error(`${chapterFile} isn't valid UTF-8`)

  const figures: { name: string; data: Buffer }[] = []
  const assetsDir = join(folder, 'assets', `ch${chapter}`)
  let assetNames: string[] = []
  try {
    assetNames = (await readdir(assetsDir)).sort()
  } catch {
    assetNames = []
  }
  for (const name of assetNames) {
    if (name.startsWith('.')) continue
    const path = join(assetsDir, name)
    if (!(await stat(path)).isFile()) continue
    figures.push({ name, data: await readFile(path) })
  }
  return { chapterFile, text, bytes, figures }
}

/** Image link targets: `![alt](target)`. */
const IMAGE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

export type BuiltBook = { files: BookFile[]; meta: BookMeta; split: SplitChapter; errors: string[] }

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
  origin: { kind: string; folder: string | null }
}): BuiltBook {
  const chapterId = `ch${input.chapter}`
  const { transcription: t } = input
  const split = splitChapter(chapterId, t.text)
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
  if (split.sections.length === 0) errors.push(`${t.chapterFile} has no ## sections`)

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
        original: { file: original, sha256: createHash('sha256').update(t.bytes).digest('hex') },
        sections: sections.map((s) => ({
          file: s.path,
          slug: s.part.slug,
          title: s.part.heading?.title?.trim() ?? s.part.slug,
          block: s.part.heading?.id ?? 'b000000',
          pages: s.part.pages,
          anchors: s.part.anchors,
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
  ]
  return { files, meta, split, errors }
}

export type AddBookResult = {
  id: string
  root: string
  chapter: string
  sections: number
  blocks: number
  figures: number
  index: IndexStats
}

/**
 * Splits one chapter of a transcription folder into a new book, checks it, writes it into
 * `booksDir` and registers and indexes the book source. Replacing a chapter comes later.
 */
export async function addBook(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    folder: string
    chapter: string
    title?: string
    author?: string
    booksDir: string
    replace?: boolean
  },
): Promise<AddBookResult> {
  if (!/^\d{2}$/.test(input.chapter)) throw new Error(`--chapter is two digits, e.g. 06`)
  const existing = getSource(db, input.id)
  if (existing && existing.notebookId !== input.notebookId) {
    throw new Error(`Source id ${input.id} is already used in notebook ${existing.notebookId}`)
  }
  if (existing && existing.kind !== 'book') {
    throw new Error(`Source ${input.id} exists and isn't a book`)
  }
  if (existing && input.replace) throw new Error("--replace isn't supported yet")
  if (existing) throw new Error(`Book already exists: ${input.id}`)
  if (!input.title || !input.author) throw new Error('A new book needs --title and --author')

  const transcription = await readTranscription(input.folder, input.chapter)
  const built = buildBook({
    chapter: input.chapter,
    transcription,
    title: input.title,
    author: input.author,
    origin: { kind: 'transcription', folder: input.folder },
  })
  if (built.errors.length > 0) throw new Error(built.errors.join('\n'))

  const root = await writeBook(input.booksDir, input.id, built.files)
  const source = await addSource(db, {
    id: input.id,
    notebookId: input.notebookId,
    kind: 'book',
    rootPath: root,
  })
  const index = await indexSource(db, source)
  const parts = [built.split.front, ...built.split.sections]
  return {
    id: input.id,
    root,
    chapter: `ch${input.chapter}`,
    sections: built.split.sections.length,
    blocks: parts.reduce((n, p) => n + p.blocks.length, 0),
    figures: transcription.figures.length,
    index,
  }
}

// ---------------------------------------------------------------------------------------------
// Reading a book's blocks back

/** A block of a book's reading copy as it is now. */
export type BookBlock = {
  id: string
  /** Its file, e.g. `ch06/01-disks-and-disk-partitions.md`. */
  file: string
  chapter: string
  hash: string
  kind: BlockKind
  /** Set when it heads a section or names a chapter. */
  heads: 'section' | 'chapter' | null
}

/** Every block of a book, by id, read from its reading copy and its markers. */
export async function bookBlocks(source: Source): Promise<Map<string, BookBlock>> {
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  const blocks = new Map<string, BookBlock>()
  for (const chapter of meta.chapters) {
    const sectionHeads = new Set(chapter.sections.map((s) => s.block))
    for (const file of [chapter.front, ...chapter.sections.map((s) => s.file)]) {
      const lines = splitLines(await source.read(file))
      for (const block of scanBlocks(lines)) {
        const id = MARKER.exec(bare(lines[block.start - 1] ?? ''))?.[1]
        if (!id) continue
        const blockId = `b${id}`
        blocks.set(blockId, {
          id: blockId,
          file,
          chapter: chapter.id,
          hash: blockHash(block.text),
          kind: block.kind,
          heads:
            blockId === chapter.block ? 'chapter' : sectionHeads.has(blockId) ? 'section' : null,
        })
      }
    }
  }
  return blocks
}
