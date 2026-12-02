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
import {
  blockOfFlag,
  type ExtractedFlag,
  flagImagePath,
  parseFlagsFile,
  replaceChapterFlags,
} from './book-flags.ts'
import { type IndexStats, indexSource } from './index/index.ts'
import { addSource, getSource, loadSource } from './registry.ts'
import {
  type BookFile,
  type IngestPdf,
  readBookFiles,
  type Source,
  writeBook,
} from './sources/index.ts'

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
  origin: z
    .object({
      kind: z.string().min(1),
      folder: z.string().nullish(),
      file: z.string().nullish(),
      sha256: z.string().nullish(),
    })
    .nullish(),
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

// ---------------------------------------------------------------------------------------------
// Keeping block ids when a chapter is added again (--replace)

/**
 * For each new block, the old block whose id it keeps, by position; null for a new id. The old
 * and new hash lists are lined up by their longest common subsequence: an unchanged block keeps
 * its id, and so does a changed block that sits alone between two unchanged ones (or between one
 * and the section's start or end). Anything else gets a new id.
 */
export function alignBlocks(
  oldHashes: readonly string[],
  newHashes: readonly string[],
): (number | null)[] {
  const n = oldHashes.length
  const m = newHashes.length
  // lcs(i, j): the LCS length of old[i..] and new[j..], in one flat table.
  const table = new Int32Array((n + 1) * (m + 1))
  const lcs = (i: number, j: number): number => table[i * (m + 1) + j] ?? 0
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * (m + 1) + j] =
        oldHashes[i] === newHashes[j]
          ? lcs(i + 1, j + 1) + 1
          : Math.max(lcs(i + 1, j), lcs(i, j + 1))
    }
  }
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (oldHashes[i] === newHashes[j]) {
      pairs.push([i, j])
      i++
      j++
    } else if (lcs(i + 1, j) >= lcs(i, j + 1)) i++
    else j++
  }
  const result: (number | null)[] = new Array(m).fill(null)
  for (const [i, j] of pairs) result[j] = i
  // A one-for-one gap between two anchors is a block changed in place.
  const anchors: [number, number][] = [[-1, -1], ...pairs, [n, m]]
  anchors.slice(1).forEach(([i1, j1], k) => {
    const [i0, j0] = anchors[k] ?? [-1, -1]
    if (i1 - i0 === 2 && j1 - j0 === 2) result[j0 + 1] = i0 + 1
  })
  return result
}

/** A block of a reading-copy file: its id from the marker above it and its text hash. */
export type FileBlock = { id: string; hash: string; block: Block }

/** The marked blocks of one reading-copy file, in order. */
export function fileBlocks(text: string): FileBlock[] {
  const lines = splitLines(text)
  const out: FileBlock[] = []
  for (const block of scanBlocks(lines)) {
    const id = MARKER.exec(bare(lines[block.start - 1] ?? ''))?.[1]
    if (id) out.push({ id: `b${id}`, hash: blockHash(block.text), block })
  }
  return out
}

/**
 * Gives a re-split chapter the ids of the blocks it had before, section by section (matched by
 * slug; the front matter is `front`). New blocks get ids no old block had, so an aside never
 * moves onto a paragraph that took its old one's place. Returns how many ids were kept.
 */
export function reuseBlockIds(
  chapterId: string,
  split: SplitChapter,
  previous: ReadonlyMap<string, readonly { id: string; hash: string }[]>,
): number {
  const oldIds = new Set([...previous.values()].flatMap((list) => list.map((b) => b.id)))
  const used = new Set<string>()
  const fresh: MarkedBlock[] = []
  let kept = 0
  for (const part of [split.front, ...split.sections]) {
    const old = previous.get(part.slug) ?? []
    const match = alignBlocks(
      old.map((b) => b.hash),
      part.blocks.map((b) => b.hash),
    )
    part.blocks.forEach((block, j) => {
      const from = match[j]
      const id = from === null || from === undefined ? undefined : old[from]?.id
      if (id && !used.has(id)) {
        block.id = id
        used.add(id)
        kept++
      } else fresh.push(block)
    })
  }
  for (const block of fresh) {
    let id = block.id
    for (let k = 1; oldIds.has(id) || used.has(id); k++) {
      id = `b${sha256(`${chapterId}\n${block.hash}\n${block.start}\n${k}`).slice(0, 7)}`
    }
    block.id = id
    used.add(id)
  }
  return kept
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
  /** From a PDF extraction: the chapter's flags and the page images they name. */
  flags?: ExtractedFlag[]
  pageImages?: { name: string; data: Buffer }[]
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

  let flags: ExtractedFlag[] = []
  try {
    flags = parseFlagsFile(await readFile(join(folder, 'flags.json'), 'utf8'))
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
      throw new Error(`flags.json: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  flags = flags.filter((f) => f.chapter === chapter)
  const pageImages: { name: string; data: Buffer }[] = []
  for (const image of new Set(flags.map((f) => f.image))) {
    pageImages.push({
      name: image.slice('flags/'.length),
      data: await readFile(join(folder, image)),
    })
  }
  return { chapterFile, text, bytes, figures, flags, pageImages }
}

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
}): BuiltBook {
  const chapterId = `ch${input.chapter}`
  const { transcription: t } = input
  const split = splitChapter(chapterId, t.text)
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
    ...(t.pageImages ?? []).map((f) => ({ path: `flags/${chapterId}/${f.name}`, data: f.data })),
  ]
  if (input.pdf) files.push({ path: `original/${input.pdf.file}`, data: input.pdf.data })
  return { files, meta, split, errors, kept }
}

export type AddBookResult = {
  id: string
  root: string
  chapter: string
  sections: number
  blocks: number
  figures: number
  /** Whether the chapter was in the book already and was replaced. */
  replaced: boolean
  /** Flags the chapter came with: still open, and settled before on the same block. */
  flags: { open: number; settled: number }
  /** Of the chapter's old blocks, how many kept their ids (0 for a new chapter). */
  kept: number
  oldBlocks: number
  index: IndexStats
}

/** A chapter's files inside a book: its reading copy, its figures and its original. */
function chapterFiles(chapter: BookMeta['chapters'][number]): (path: string) => boolean {
  return (path) =>
    path.startsWith(`${chapter.id}/`) ||
    path.startsWith(`assets/${chapter.id}/`) ||
    path.startsWith(`flags/${chapter.id}/`) ||
    path === chapter.original.file
}

/**
 * Splits one chapter of a transcription folder into a book and registers and indexes it. A new
 * id makes a new book. An existing book gains the chapter, or with `replace` has it replaced:
 * blocks keep their ids where they are unchanged or changed in place (reuseBlockIds), so asides
 * stay on their passages and those whose passage changed read as stale. Nothing is written
 * unless the new reading copy passes its checks; the book is written whole.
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
    /** Set when the folder is a PDF extraction job (ADR-0016). */
    pdf?: IngestPdf
  },
): Promise<AddBookResult> {
  if (!/^\d{2}$/.test(input.chapter)) throw new Error(`--chapter is two digits, e.g. 06`)
  const chapterId = `ch${input.chapter}`
  const existing = getSource(db, input.id)
  if (existing && existing.notebookId !== input.notebookId) {
    throw new Error(`Source id ${input.id} is already used in notebook ${existing.notebookId}`)
  }
  if (existing && existing.kind !== 'book') {
    throw new Error(`Source ${input.id} exists and isn't a book`)
  }

  let oldMeta: BookMeta | null = null
  let oldFiles: BookFile[] = []
  let previous: Map<string, { id: string; hash: string }[]> | undefined
  let oldChapter: BookMeta['chapters'][number] | undefined
  if (existing) {
    const source = await loadSource(db, input.id)
    oldMeta = parseBookMeta(await source.read(BOOK_META_FILE))
    oldChapter = oldMeta.chapters.find((c) => c.id === chapterId)
    if (oldChapter && !input.replace) {
      throw new Error(`${input.id} already has ${chapterId} (use --replace to update it)`)
    }
    if (oldChapter) {
      previous = new Map()
      previous.set('front', fileBlocks(await source.read(oldChapter.front)))
      for (const section of oldChapter.sections) {
        previous.set(section.slug, fileBlocks(await source.read(section.file)))
      }
    }
    oldFiles = await readBookFiles(existing.rootPath)
  }
  const title = input.title ?? oldMeta?.title
  const author = input.author ?? oldMeta?.author
  if (!title || !author) throw new Error('A new book needs --title and --author')

  const transcription = await readTranscription(input.folder, input.chapter)
  const built = buildBook({
    chapter: input.chapter,
    transcription,
    title,
    author,
    origin: input.pdf
      ? { kind: 'pdf', file: input.pdf.file, sha256: input.pdf.sha256 }
      : { kind: 'transcription', folder: input.folder },
    pdf: input.pdf ? { file: input.pdf.file, data: await readFile(input.pdf.path) } : undefined,
    previous,
  })
  if (built.errors.length > 0) throw new Error(built.errors.join('\n'))

  let files = built.files
  if (oldMeta) {
    const builtChapter = built.meta.chapters[0]
    if (!builtChapter) throw new Error(`No chapter built for ${chapterId}`)
    const others = oldMeta.chapters.filter((c) => c.id !== chapterId)
    const meta: BookMeta = {
      ...built.meta,
      chapters: [...others, builtChapter].sort((a, b) => a.id.localeCompare(b.id)),
    }
    const replaced = oldChapter ? chapterFiles(oldChapter) : () => false
    // Files the new chapter brings replace the book's (the PDF, shared by its chapters).
    const builtPaths = new Set(built.files.map((f) => f.path))
    files = [
      { path: BOOK_META_FILE, data: stringifyYaml(meta, { lineWidth: 0 }) },
      ...oldFiles.filter(
        (f) => f.path !== BOOK_META_FILE && !replaced(f.path) && !builtPaths.has(f.path),
      ),
      ...built.files.filter((f) => f.path !== BOOK_META_FILE),
    ]
  }

  const root = await writeBook(input.booksDir, input.id, files, { replace: existing !== null })
  const source = existing
    ? await loadSource(db, input.id)
    : await addSource(db, {
        id: input.id,
        notebookId: input.notebookId,
        kind: 'book',
        rootPath: root,
      })
  const flags = replaceChapterFlags(
    db,
    input.id,
    chapterId,
    (transcription.flags ?? []).map((f) => ({
      block: blockOfFlag(built.split, f),
      kind: f.kind,
      reason: f.reason,
      pdfPage: f.pdf_page,
      image: flagImagePath(chapterId, f.image),
    })),
  )
  const index = await indexSource(db, source)
  const parts = [built.split.front, ...built.split.sections]
  return {
    id: input.id,
    root,
    chapter: chapterId,
    sections: built.split.sections.length,
    blocks: parts.reduce((n, p) => n + p.blocks.length, 0),
    figures: transcription.figures.length,
    replaced: oldChapter !== undefined,
    flags,
    kept: built.kept,
    oldBlocks: previous ? [...previous.values()].reduce((n, l) => n + l.length, 0) : 0,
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
      for (const { id: blockId, hash, block } of fileBlocks(await source.read(file))) {
        blocks.set(blockId, {
          id: blockId,
          file,
          chapter: chapter.id,
          hash,
          kind: block.kind,
          heads:
            blockId === chapter.block ? 'chapter' : sectionHeads.has(blockId) ? 'section' : null,
        })
      }
    }
  }
  return blocks
}
