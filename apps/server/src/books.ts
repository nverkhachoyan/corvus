/**
 * Books Corvus keeps. A chapter transcription is split at its `##` headings into a
 * reading copy, never rewritten. Each top-level block gets a marker line, `<!-- b:7f3a2c -->`,
 * naming it for asides. Removing the markers and joining the files gives back the original byte
 * for byte, and `addBook` checks that before it writes anything.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { BookDto, BookSectionDto } from '@corvus/shared/books'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { z } from 'zod'
import {
  type BookEditInput,
  blockOfFlag,
  type ExtractedFlag,
  flagImagePath,
  listEdits,
  listOverrides,
  parseFlagsFile,
  reopenFixedFlags,
  replaceChapterFlags,
  saveEdits,
  saveOverride,
  setBlockFlagsFixed,
} from './book-flags.ts'
import { type IndexStats, indexPath, indexSource } from './index/index.ts'
import { addSource, getSource, loadSource } from './registry.ts'
import {
  type BookFile,
  type IngestPdf,
  listBookPaths,
  readBookFiles,
  type Source,
  writeBook,
  writeBookChapter,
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
  generated: z.boolean().optional(),
})

const chapterSchema = z.object({
  id: z.string().regex(/^ch\d+$/),
  title: z.string().min(1),
  block: z.string().regex(/^b[0-9a-f]{6,}$/),
  pages: z.string().nullish(),
  front: z.string().min(1),
  anchors: z.array(z.string()).default([]),
  original: z.object({ file: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  sections: z.array(sectionSchema).min(1),
})

export const bookMetaSchema = z.object({
  title: z.string().min(1),
  author: z.string(),
  origin: z
    .object({
      kind: z.string().min(1),
      folder: z.string().nullish(),
      file: z.string().nullish(),
      sha256: z.string().nullish(),
      url: z.string().nullish(),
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
    fromPdf: meta.origin?.kind === 'pdf',
    chapters: meta.chapters.map((c) => ({
      id: c.id,
      title: c.title,
      block: c.block,
      pages: c.pages ?? null,
      front: c.front,
      anchors: c.anchors,
      sections: c.sections.map((s) => ({
        file: s.file,
        slug: s.slug,
        title: s.title,
        block: s.block,
        pages: s.pages ?? null,
        anchors: s.anchors,
        ...(s.generated ? { generated: true } : {}),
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

/**
 * An agent-chosen section split point for a chapter without `##` headings: the block where a
 * section begins and the plain label stored for it in `book.yaml` (never inserted into the text).
 */
export type SectionSplit = {
  /** Block id (`b7f3a2c`) of the first block of this section. */
  block: string
  /** Plain section label stored in `book.yaml`. */
  title: string
}

export type ChapterPart = {
  /** Lines of the transcription it holds (0-based, end exclusive). */
  start: number
  end: number
  text: string
  /**
   * The `##` heading that opens a section; null for the front matter, for the one section
   * of a chapter with no `##` headings, and for agent-split sections.
   */
  heading: MarkedBlock | null
  /** Plain section label when split without `##` headings (stored in `book.yaml`). */
  title?: string
  /** True when the section boundary and label were chosen for a chapter without `##` headings. */
  generated?: boolean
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

/** Whether a block is a `## Contents` heading (which stays in front matter). */
export function isContentsHeading(b: Block): boolean {
  return b.level === 2 && b.title?.trim().toLowerCase() === 'contents'
}

/** Whether a chapter has any `##` section headings (other than `## Contents`). */
export function chapterHasSectionHeadings(blocks: readonly Block[]): boolean {
  return blocks.some((b) => b.level === 2 && !isContentsHeading(b))
}

/**
 * The index of the first body block of a chapter without `##` headings: the first block after
 * the `#` title, opening source-note quote, and `## Contents` list.
 */
export function chapterBodyStart(blocks: readonly Block[]): number {
  let k = 0
  while (k < blocks.length) {
    const b = blocks[k]
    const prev = blocks[k - 1]
    const front =
      b !== undefined &&
      (b.level === 1 ||
        isContentsHeading(b) ||
        (b.kind === 'quote' && blocks.slice(0, k).every((x) => x.level === 1)) ||
        (b.kind === 'list' && prev !== undefined && isContentsHeading(prev)))
    if (!front) break
    k++
  }
  return k
}

/**
 * Splits a chapter at its `##` headings. A section starts at the anchors, page markers and blank
 * lines directly above its heading, so it opens with its own anchor and page number. Everything
 * before the first section (the title, the source note, the contents and the chapter's opening
 * paragraphs) is the front matter. A `## Contents` heading doesn't start a section.
 *
 * When a chapter has no `##` headings, optional `splits` divide its body blocks into named
 * sections whose plain labels are stored in `book.yaml` without altering the chapter text.
 */
export function splitChapter(
  chapterId: string,
  text: string,
  splits?: readonly SectionSplit[],
): SplitChapter {
  const lines = splitLines(text)
  const blocks = assignBlockIds(chapterId, scanBlocks(lines))
  const chapterTitle = blocks.find((b) => b.level === 1)?.title?.trim() ?? chapterId

  const starts: {
    line: number
    heading: MarkedBlock | null
    label?: string
    slug?: string
    generated?: boolean
  }[] = []
  const startAt = (
    block: MarkedBlock,
    previousEnd: number,
    heading: MarkedBlock | null,
    extra?: { label?: string; slug?: string; generated?: boolean },
  ) => {
    let line = block.start
    while (line > previousEnd && isUnmarked(lines[line - 1] ?? '')) line--
    // Blank lines stay with the part before, so a section opens on its anchor.
    while (line < block.start && BLANK.test(bare(lines[line] ?? ''))) line++
    starts.push({ line, heading, ...extra })
  }

  if (chapterHasSectionHeadings(blocks)) {
    if (splits && splits.length > 0) {
      throw new Error(
        `${chapterId} already has ## headings; section splits are only for chapters without ## headings`,
      )
    }
    let previousEnd = 0
    for (const block of blocks) {
      if (block.level === 2 && !isContentsHeading(block)) startAt(block, previousEnd, block)
      previousEnd = block.end
    }
  } else {
    // A chapter with no `##` headings (a novel's or essay's): body starts after title/note/contents.
    const k = chapterBodyStart(blocks)
    const bodyBlocks = blocks.slice(k)
    if (splits && splits.length > 0) {
      if (bodyBlocks.length === 0) {
        throw new Error(`${chapterId} has no body blocks to split`)
      }
      const bodyIndexById = new Map(bodyBlocks.map((b, idx) => [b.id, idx]))
      const resolved: { index: number; title: string }[] = []
      let lastIdx = -1
      for (const split of splits) {
        const label = split.title.replace(/[\r\n]+/g, ' ').trim()
        if (!label) throw new Error('A section split needs a non-empty title')
        if (label.length > 200) {
          throw new Error(`Section split title is too long: ${label.slice(0, 40)}…`)
        }
        const idx = bodyIndexById.get(split.block)
        if (idx === undefined) {
          throw new Error(`Split block ${split.block} is not a body block in ${chapterId}`)
        }
        if (idx <= lastIdx) {
          throw new Error(
            `Split blocks must be in ascending order without duplicates (${split.block})`,
          )
        }
        lastIdx = idx
        resolved.push({ index: idx, title: label })
      }
      if ((resolved[0]?.index ?? 0) > 0) {
        resolved.unshift({ index: 0, title: chapterTitle })
      }
      const usedSlugs = new Set<string>(['front'])
      const uniqueSlug = (label: string): string => {
        const base = slugify(label) || 'section'
        if (!usedSlugs.has(base)) {
          usedSlugs.add(base)
          return base
        }
        let n = 2
        while (usedSlugs.has(`${base}-${n}`)) n++
        const slug = `${base}-${n}`
        usedSlugs.add(slug)
        return slug
      }
      for (const entry of resolved) {
        const block = bodyBlocks[entry.index]
        if (!block) continue
        const prev = blocks[k + entry.index - 1]
        startAt(block, prev?.end ?? 0, null, {
          label: entry.title,
          slug: uniqueSlug(entry.title),
          generated: true,
        })
      }
    } else {
      const body = bodyBlocks[0]
      if (body) startAt(body, blocks[k - 1]?.end ?? 0, null)
    }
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

  const part = (
    start: number,
    end: number,
    heading: MarkedBlock | null,
    extra?: { label?: string; slug?: string; generated?: boolean },
  ): ChapterPart => {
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
    // An anchor names the section's file only when it reads as a slug (a web page's ids may not).
    const ownSlug = own && /^[a-z0-9][a-z0-9-]*$/.test(own) ? own : undefined
    return {
      start,
      end,
      text: partLines.join(''),
      heading,
      ...(extra?.label ? { title: extra.label } : {}),
      ...(extra?.generated ? { generated: true } : {}),
      slug: extra?.slug
        ? extra.slug
        : heading
          ? (ownSlug ?? slugify(heading.title ?? ''))
          : start === 0
            ? 'front'
            : slugify(chapterTitle) || 'text',
      blocks: blocks.filter((b) => b.start >= start && b.end <= end),
      anchors,
      pages: pageRange(first, last),
    }
  }

  const frontEnd = starts[0]?.line ?? lines.length
  const front = part(0, frontEnd, null)
  const sections = starts.map((s, i) =>
    part(s.line, starts[i + 1]?.line ?? lines.length, s.heading, {
      label: s.label,
      slug: s.slug,
      generated: s.generated,
    }),
  )
  const title = blocks.find((b) => b.level === 1)
  const firstPage = pageAt.find((p) => p !== null) ?? null
  const lastPage = [...pageAt].reverse().find((p) => p !== null) ?? null
  return {
    title: chapterTitle,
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
  options?: { inPlace?: boolean },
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
  if (options?.inPlace !== false) {
    // A one-for-one gap between two anchors is a block changed in place.
    const anchors: [number, number][] = [[-1, -1], ...pairs, [n, m]]
    anchors.slice(1).forEach(([i1, j1], k) => {
      const [i0, j0] = anchors[k] ?? [-1, -1]
      if (i1 - i0 === 2 && j1 - j0 === 2) result[j0 + 1] = i0 + 1
    })
  }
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
  const newSlugs = new Set([split.front.slug, ...split.sections.map((s) => s.slug)])
  const used = new Set<string>()
  const freshFixed: MarkedBlock[] = []
  const freshRenamed: MarkedBlock[] = []
  let kept = 0
  for (const part of [split.front, ...split.sections]) {
    const old = previous.get(part.slug) ?? []
    const match = alignBlocks(
      old.map((b) => b.hash),
      part.blocks.map((b) => b.hash),
    )
    const bucket = part !== split.front && !previous.has(part.slug) ? freshRenamed : freshFixed
    part.blocks.forEach((block, j) => {
      const from = match[j]
      const id = from === null || from === undefined ? undefined : old[from]?.id
      if (id && !used.has(id)) {
        block.id = id
        used.add(id)
        kept++
      } else bucket.push(block)
    })
  }
  // When section slugs changed (e.g. splitting a headingless chapter into named sections, or
  // resetting splits), match blocks from removed slugs against added slugs by exact hash LCS
  // so existing block ids stay put, while blocks moved between unchanged sections still get new ids.
  const unusedOld: { id: string; hash: string }[] = []
  for (const [slug, list] of previous) {
    if (slug === 'front' || newSlugs.has(slug)) continue
    for (const item of list) {
      if (!used.has(item.id)) unusedOld.push(item)
    }
  }
  const stillFresh: MarkedBlock[] = [...freshFixed]
  if (unusedOld.length > 0 && freshRenamed.length > 0) {
    const cross = alignBlocks(
      unusedOld.map((b) => b.hash),
      freshRenamed.map((b) => b.hash),
      { inPlace: false },
    )
    freshRenamed.forEach((block, j) => {
      const from = cross[j]
      const id = from === null || from === undefined ? undefined : unusedOld[from]?.id
      if (id && !used.has(id)) {
        block.id = id
        used.add(id)
        kept++
      } else stillFresh.push(block)
    })
  } else {
    stillFresh.push(...freshRenamed)
  }
  for (const block of stillFresh) {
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

/** The chapter files of a transcription folder, or a plain error when there's no such folder. */
async function readChaptersDir(folder: string): Promise<string[]> {
  try {
    return await readdir(join(folder, 'chapters'))
  } catch (err) {
    if (
      err instanceof Error &&
      'code' in err &&
      (err.code === 'ENOENT' || err.code === 'ENOTDIR')
    ) {
      throw new Error(
        `No transcription folder at ${folder} (expected ${join(folder, 'chapters')}/NN-*.md)`,
      )
    }
    throw err
  }
}

export async function readTranscription(folder: string, chapter: string): Promise<Transcription> {
  const chaptersDir = join(folder, 'chapters')
  const names = (await readChaptersDir(folder)).filter(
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
  /** The person's fixes replayed on the new text, and those whose old text wasn't found. */
  overrides: { applied: number; missed: number }
  /** The agent's recorded edits replayed on pages whose extracted text is the same. */
  agentEdits: number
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

const READING_COPY = /^ch\d+\/.+\.md$/

/** Agent crops kept in the book, read back when a re-extract still cites them. */
async function carriedAgentFigures(
  root: string,
  chapterId: string,
  text: string,
  figureNames: ReadonlySet<string>,
): Promise<{ name: string; data: Buffer }[]> {
  let names: string[] = []
  try {
    names = await readdir(join(root, 'assets', chapterId))
  } catch {
    return []
  }
  const out: { name: string; data: Buffer }[] = []
  for (const name of names) {
    if (name.startsWith('.') || !name.includes('-agent-figure-') || figureNames.has(name)) continue
    if (!text.includes(name)) continue
    out.push({ name, data: await readFile(join(root, 'assets', chapterId, name)) })
  }
  return out
}

function countChunks(db: DatabaseSync, sourceId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM chunks WHERE source_id = ?').get(sourceId)
  if (!row || typeof row !== 'object' || !('count' in row)) return 0
  const count = row.count
  if (typeof count === 'number') return count
  if (typeof count === 'bigint') return Number(count)
  return 0
}

/** Indexes the reading-copy files that changed and stamps `last_indexed_at`. */
async function indexPaths(
  db: DatabaseSync,
  source: Source,
  paths: readonly string[],
): Promise<IndexStats> {
  const counts = { added: 0, updated: 0, removed: 0, unchanged: 0 }
  for (const path of paths) {
    counts[await indexPath(db, source, path)] += 1
  }
  db.prepare('UPDATE sources SET last_indexed_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    source.id,
  )
  return { ...counts, chunks: countChunks(db, source.id) }
}

type ChapterPlan = {
  chapterId: string
  built: BuiltBook
  transcription: Transcription
  agentApplied: number
  overridesApplied: number
  overridesMissed: number
}

/**
 * Maps an existing chapter's generated section splits onto updated chapter text by aligning old
 * and new body blocks. Returns undefined when the new text now has `##` headings or no splits match.
 */
function carryCustomSplits(
  chapterId: string,
  text: string,
  oldSections: readonly { block: string; title: string }[],
  oldBody: readonly { id: string; hash: string }[],
): SectionSplit[] | undefined {
  const blocks = assignBlockIds(chapterId, scanBlocks(splitLines(text)))
  if (chapterHasSectionHeadings(blocks)) return undefined
  const newBody = blocks.slice(chapterBodyStart(blocks))
  if (newBody.length === 0 || oldBody.length === 0) return undefined
  const match = alignBlocks(
    oldBody.map((b) => b.hash),
    newBody.map((b) => b.hash),
  )
  const oldToNew = new Map<number, MarkedBlock>()
  match.forEach((oldIdx, newIdx) => {
    const nb = newBody[newIdx]
    if (oldIdx !== null && nb && !oldToNew.has(oldIdx)) oldToNew.set(oldIdx, nb)
  })
  const splits: SectionSplit[] = []
  const seenBlocks = new Set<string>()
  for (const s of oldSections) {
    const oldIdx = oldBody.findIndex((b) => b.id === s.block)
    if (oldIdx < 0) continue
    const mapped = oldToNew.get(oldIdx)
    if (!mapped || seenBlocks.has(mapped.id)) continue
    seenBlocks.add(mapped.id)
    splits.push({ block: mapped.id, title: s.title })
  }
  return splits.length > 0 ? splits : undefined
}

/**
 * One chapter ready to write: overrides and accepted agent edits replayed, figures carried,
 * checks passed. The PDF bytes are included only when `pdfData` is set.
 */
async function planChapter(
  db: DatabaseSync,
  input: {
    id: string
    folder: string
    chapter: string
    title: string
    author: string
    pdf?: IngestPdf
    pdfData?: Buffer
    transcription?: Transcription
    oldMeta: BookMeta | null
    oldRoot: string | null
    previous?: ReadonlyMap<string, readonly { id: string; hash: string }[]>
    /** Explicit splits to apply; `[]` resets custom splits; undefined carries existing ones. */
    splits?: readonly SectionSplit[]
    /** Existing chapter's generated sections and body blocks, for carrying splits across edits. */
    carriedSplits?: {
      sections: readonly { block: string; title: string }[]
      oldBody: readonly { id: string; hash: string }[]
    }
    /** Where a new book came from, when not a PDF or a transcription folder (a website). */
    origin?: NonNullable<BookMeta['origin']>
  },
): Promise<ChapterPlan> {
  const chapterId = `ch${input.chapter}`
  const read = input.transcription ?? (await readTranscription(input.folder, input.chapter))
  const fresh = input.oldMeta !== null && !input.transcription
  const overrides = fresh ? listOverrides(db, input.id, chapterId) : []
  const recorded = fresh
    ? listEdits(db, input.id, chapterId).filter(
        (edit) =>
          edit.status === 'accepted' &&
          !overrides.some(
            (override) =>
              override.pdfPage === edit.pdfPage &&
              edit.oldText.includes(override.oldText) &&
              !edit.newText.includes(override.oldText),
          ),
      )
    : []
  const agent = splicePages(read.text, recorded)
  const replayed = applyOverrides(agent.text, overrides)
  const changedText = agent.applied > 0 || replayed.edits.length > 0
  const figureNames = new Set(read.figures.map((figure) => figure.name))
  const carried = input.oldRoot
    ? await carriedAgentFigures(input.oldRoot, chapterId, replayed.text, figureNames)
    : []
  const transcription: Transcription = {
    ...read,
    text: replayed.text,
    bytes: changedText ? Buffer.from(replayed.text, 'utf8') : read.bytes,
    figures: [...read.figures, ...carried],
    flags:
      read.flags &&
      shiftFlags(
        [
          ...shiftFlags(read.flags, agent.edits),
          ...keepHyphenFlags(read.flags, agent.text, agent.edits),
        ],
        replayed.edits,
      ),
  }
  const origin: NonNullable<BookMeta['origin']> = input.pdf
    ? { kind: 'pdf', file: input.pdf.file, sha256: input.pdf.sha256 }
    : input.origin
      ? input.origin
      : input.transcription && input.oldMeta?.origin
        ? input.oldMeta.origin
        : { kind: 'transcription', folder: input.folder }
  const effectiveSplits =
    input.splits !== undefined
      ? input.splits
      : input.carriedSplits
        ? carryCustomSplits(
            chapterId,
            transcription.text,
            input.carriedSplits.sections,
            input.carriedSplits.oldBody,
          )
        : undefined
  const built = buildBook({
    chapter: input.chapter,
    transcription,
    title: input.title,
    author: input.author,
    origin,
    pdf: input.pdf && input.pdfData ? { file: input.pdf.file, data: input.pdfData } : undefined,
    previous: input.previous,
    splits: effectiveSplits,
  })
  if (built.errors.length > 0) throw new Error(built.errors.join('\n'))
  return {
    chapterId,
    built,
    transcription,
    agentApplied: agent.applied,
    overridesApplied: replayed.edits.length,
    overridesMissed: replayed.missed,
  }
}

function flagRows(plan: ChapterPlan) {
  return (plan.transcription.flags ?? []).map((flag) => ({
    block: blockOfFlag(plan.built.split, flag),
    kind: flag.kind,
    reason: flag.reason,
    pdfPage: flag.pdf_page,
    image: flagImagePath(plan.chapterId, flag.image),
  }))
}

/**
 * Splits one chapter of a transcription folder into a book and registers and indexes it. A new
 * id makes a new book, written whole. An existing book gains the chapter, or with `replace` has
 * it replaced, and only that chapter's files and `book.yaml` are written: blocks keep their ids
 * where they are unchanged or changed in place (reuseBlockIds), so asides stay on their passages
 * and those whose passage changed read as stale. Nothing is written unless the new reading copy
 * passes its checks.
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
    /** Set when the folder is a PDF extraction job. */
    pdf?: IngestPdf
    /** The chapter as it is to be written, instead of reading it from `folder`. */
    transcription?: Transcription
    /** The agent pass's edits from the job, kept with the book. */
    edits?: readonly BookEditInput[]
    /**
     * Changes to the old blocks the new ones are lined up with (reuseBlockIds). `drop`: a block
     * joined into the one above, left out so the joined block keeps the upper one's id.
     * `rehash`: a block whose fix is undone, given the hash of the text it goes back to, so it
     * keeps its id.
     */
    lineUp?: { drop?: string; rehash?: { id: string; hash: string } }
    /** Agent-chosen section splits for a chapter without `##` headings (`[]` resets custom splits). */
    splits?: readonly SectionSplit[]
  },
): Promise<AddBookResult> {
  if (!/^\d{2}$/.test(input.chapter)) throw new Error(`--chapter is two digits, e.g. 06`)
  // Check the folder first, so a mistyped path isn't reported as a missing --title.
  if (!input.transcription) await readChaptersDir(input.folder)
  const chapterId = `ch${input.chapter}`
  const existing = getSource(db, input.id)
  if (existing && existing.notebookId !== input.notebookId) {
    throw new Error(`Source id ${input.id} is already used in notebook ${existing.notebookId}`)
  }
  if (existing && existing.kind !== 'book') {
    throw new Error(`Source ${input.id} exists and isn't a book`)
  }

  let oldMeta: BookMeta | null = null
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
      const { drop, rehash } = input.lineUp ?? {}
      const blocksOf = async (file: string) =>
        fileBlocks(await source.read(file))
          .filter((b) => b.id !== drop)
          .map((b) => (b.id === rehash?.id ? { ...b, hash: rehash.hash } : b))
      previous.set('front', await blocksOf(oldChapter.front))
      for (const section of oldChapter.sections) {
        previous.set(section.slug, await blocksOf(section.file))
      }
    }
  }
  const title = input.title ?? oldMeta?.title
  const author = input.author ?? oldMeta?.author ?? ''
  if (!title) throw new Error('A new book needs --title')

  const pdfRel = input.pdf ? `original/${input.pdf.file}` : null
  const oldPaths = existing ? await listBookPaths(existing.rootPath) : []
  const havePdf = pdfRel !== null && oldPaths.includes(pdfRel)
  const pdfData = input.pdf && !havePdf ? await readFile(input.pdf.path) : undefined
  const carriedSplits =
    input.splits === undefined &&
    oldChapter &&
    previous &&
    oldChapter.sections.some((s) => s.generated)
      ? {
          sections: oldChapter.sections.map((s) => ({ block: s.block, title: s.title })),
          oldBody: oldChapter.sections.flatMap((s) => previous.get(s.slug) ?? []),
        }
      : undefined
  const plan = await planChapter(db, {
    id: input.id,
    folder: input.folder,
    chapter: input.chapter,
    title,
    author,
    pdf: input.pdf,
    pdfData,
    transcription: input.transcription,
    oldMeta,
    oldRoot: existing?.rootPath ?? null,
    previous,
    splits: input.splits,
    carriedSplits,
  })
  const { built, transcription } = plan

  let root: string
  let changedPaths: string[] = []
  if (oldMeta && existing) {
    const builtChapter = built.meta.chapters[0]
    if (!builtChapter) throw new Error(`No chapter built for ${chapterId}`)
    const meta: BookMeta = {
      ...built.meta,
      chapters: [...oldMeta.chapters.filter((c) => c.id !== chapterId), builtChapter].sort((a, b) =>
        a.id.localeCompare(b.id),
      ),
    }
    const files: BookFile[] = [
      { path: BOOK_META_FILE, data: stringifyYaml(meta, { lineWidth: 0 }) },
      ...built.files.filter((file) => file.path !== BOOK_META_FILE),
    ]
    const writing = new Set(files.map((file) => file.path))
    const replaced = oldChapter ? chapterFiles(oldChapter) : () => false
    const remove = oldPaths.filter((path) => replaced(path) && !writing.has(path))
    root = await writeBookChapter(input.booksDir, input.id, files, remove)
    changedPaths = [...files.map((file) => file.path), ...remove].filter((path) =>
      READING_COPY.test(path),
    )
  } else {
    root = await writeBook(input.booksDir, input.id, built.files)
  }

  const source = existing
    ? await loadSource(db, input.id)
    : await addSource(db, {
        id: input.id,
        notebookId: input.notebookId,
        kind: 'book',
        rootPath: root,
      })
  // A chapter written from its own text (a fix) keeps its flags; an extraction brings new ones.
  const flags = transcription.flags
    ? replaceChapterFlags(db, input.id, chapterId, flagRows(plan))
    : { open: 0, settled: 0 }
  saveEdits(
    db,
    input.id,
    (input.edits ?? []).filter((edit) => edit.chapter === chapterId),
  )
  const index = existing
    ? await indexPaths(db, source, changedPaths)
    : await indexSource(db, source)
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
    overrides: { applied: plan.overridesApplied, missed: plan.overridesMissed },
    agentEdits: plan.agentApplied,
    kept: built.kept,
    oldBlocks: previous ? [...previous.values()].reduce((n, l) => n + l.length, 0) : 0,
    index,
  }
}

/**
 * Adds every chapter of a new book in one write, one flag transaction and one index pass.
 * The book must not exist yet; a chapter of a book that does is `addBook`.
 */
export async function addBookChapters(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    folder: string
    chapters: readonly string[]
    title: string
    author?: string
    booksDir: string
    pdf?: IngestPdf
    edits?: readonly BookEditInput[]
    origin?: NonNullable<BookMeta['origin']>
    /** Agent-chosen section splits keyed by chapter id (`chNN`) or two-digit number (`NN`). */
    splitsByChapter?: ReadonlyMap<string, readonly SectionSplit[]>
  },
): Promise<{ id: string; root: string; chapters: string[]; flags: number; index: IndexStats }> {
  if (input.chapters.length === 0) throw new Error('A book needs a chapter')
  for (const chapter of input.chapters) {
    if (!/^\d{2}$/.test(chapter)) throw new Error('--chapter is two digits, e.g. 06')
  }
  if (getSource(db, input.id)) throw new Error(`Source id ${input.id} already exists`)
  const title = input.title.trim()
  if (!title) throw new Error('A book needs a title')
  const author = (input.author ?? '').trim()
  const pdfData = input.pdf ? await readFile(input.pdf.path) : undefined
  const plans: ChapterPlan[] = []
  for (const chapter of input.chapters) {
    const splits = input.splitsByChapter?.get(`ch${chapter}`) ?? input.splitsByChapter?.get(chapter)
    plans.push(
      await planChapter(db, {
        id: input.id,
        folder: input.folder,
        chapter,
        title,
        author,
        pdf: input.pdf,
        pdfData,
        oldMeta: null,
        oldRoot: null,
        origin: input.origin,
        splits,
      }),
    )
  }
  const chapters = plans.map((plan) => {
    const chapter = plan.built.meta.chapters[0]
    if (!chapter) throw new Error(`No chapter built for ${plan.chapterId}`)
    return chapter
  })
  chapters.sort((a, b) => a.id.localeCompare(b.id))
  const first = plans[0]
  if (!first) throw new Error('A book needs a chapter')
  const meta: BookMeta = { ...first.built.meta, title, author, chapters }
  const pdfRel = input.pdf ? `original/${input.pdf.file}` : null
  const files: BookFile[] = [{ path: BOOK_META_FILE, data: stringifyYaml(meta, { lineWidth: 0 }) }]
  const seen = new Set<string>([BOOK_META_FILE])
  for (const plan of plans) {
    for (const file of plan.built.files) {
      if (file.path === BOOK_META_FILE || file.path === pdfRel || seen.has(file.path)) continue
      seen.add(file.path)
      files.push(file)
    }
  }
  if (pdfRel && pdfData) files.push({ path: pdfRel, data: pdfData })
  const root = await writeBook(input.booksDir, input.id, files)
  const source = await addSource(db, {
    id: input.id,
    notebookId: input.notebookId,
    kind: 'book',
    rootPath: root,
  })
  let flags = 0
  db.exec('BEGIN')
  try {
    for (const plan of plans) {
      if (!plan.transcription.flags) continue
      flags += replaceChapterFlags(
        db,
        input.id,
        plan.chapterId,
        flagRows(plan),
        new Date().toISOString(),
        false,
      ).open
    }
    saveEdits(db, input.id, input.edits ?? [])
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  const index = await indexSource(db, source)
  return {
    id: input.id,
    root,
    chapters: chapters.map((chapter) => chapter.id),
    flags,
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

// ---------------------------------------------------------------------------------------------
// A person's fixes

/** Where an override replaced text: its first line, and its old and new line counts. */
export type OverrideEdit = { line: number; oldLines: number; newLines: number }

const lineCount = (text: string): number => text.split('\n').length

/**
 * Applies fixes to a chapter's text, in order. Each replaces its old text where it stands as
 * whole lines (the first such place); one whose old text isn't there is skipped.
 */
export function applyOverrides(
  text: string,
  overrides: readonly { oldText: string; newText: string }[],
): { text: string; edits: OverrideEdit[]; missed: number } {
  let out = text
  const edits: OverrideEdit[] = []
  let missed = 0
  for (const o of overrides) {
    const at = findLines(out, o.oldText, 0)
    if (at < 0) {
      missed++
      continue
    }
    edits.push({
      line: lineCount(out.slice(0, at)) - 1,
      oldLines: lineCount(o.oldText),
      newLines: lineCount(o.newText),
    })
    out = out.slice(0, at) + o.newText + out.slice(at + o.oldText.length)
  }
  return { text: out, edits, missed }
}

/** The offset of `needle` standing as whole lines in `text`, at or after `from`; else -1. */
function findLines(text: string, needle: string, from: number, nth = 0): number {
  let seen = 0
  let at = text.indexOf(needle, from)
  while (at >= 0) {
    const startsLine = at === 0 || text[at - 1] === '\n'
    const end = at + needle.length
    const endsLine = end === text.length || text[end] === '\n' || text[end] === '\r'
    if (startsLine && endsLine) {
      if (seen === nth) return at
      seen++
    }
    at = text.indexOf(needle, at + 1)
  }
  return -1
}

/**
 * Flags of an extraction moved to the lines they're on once fixes are applied. A flag on text a
 * fix replaced goes: the person has already fixed that block.
 */
export function shiftFlags(
  flags: readonly ExtractedFlag[],
  edits: readonly OverrideEdit[],
): ExtractedFlag[] {
  const out: ExtractedFlag[] = []
  for (const f of flags) {
    let line = f.line
    let fixed = false
    if (line !== null) {
      for (const e of edits) {
        if (line >= e.line && line < e.line + e.oldLines) fixed = true
        else if (line >= e.line + e.oldLines) line += e.newLines - e.oldLines
      }
    }
    if (!fixed) out.push({ ...f, line })
  }
  return out
}

/**
 * The hyphen flags inside an agent's edited spans: a line-end hyphen is wording, which the agent
 * can't settle either, so they stay open, moved to the block of the new text that holds their
 * word (the reason quotes it), or to the span's first line.
 */
export function keepHyphenFlags(
  flags: readonly ExtractedFlag[],
  text: string,
  edits: readonly OverrideEdit[],
): ExtractedFlag[] {
  const lines = text.split('\n')
  const squash = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const out: ExtractedFlag[] = []
  for (const f of flags) {
    if (f.kind !== 'hyphen' || f.line === null) continue
    // Edits apply in turn, each in the text the ones before it left, as in shiftFlags.
    let line = f.line
    for (const e of edits) {
      if (line >= e.line && line < e.line + e.oldLines) {
        const word = squash(/“([^”]+)”/.exec(f.reason)?.[1] ?? '')
        let at = e.line
        for (let i = e.line; word && i < e.line + e.newLines; i++) {
          if (squash(lines[i] ?? '').includes(word)) {
            at = i
            break
          }
        }
        while (at > e.line && (lines[at - 1] ?? '').trim() !== '') at--
        out.push({ ...f, line: at })
        break
      }
      if (line >= e.line + e.oldLines) line += e.newLines - e.oldLines
    }
  }
  return out
}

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

/**
 * Where one PDF page's Markdown is in a chapter the extractor wrote: from after its page
 * comment to the next page's anchor, or the end (as `pdf-extract`'s page_markdown).
 */
export function pageSpan(text: string, pdfPage: number): { start: number; end: number } | null {
  const marks = [...text.matchAll(/^<!-- source: .*?full-pdf-page: (\d+) .*?-->\n/gm)]
  for (let k = 0; k < marks.length; k++) {
    const m = marks[k]
    if (!m || Number(m[1]) !== pdfPage) continue
    const start = (m.index ?? 0) + m[0].length
    const next = marks[k + 1]
    let end = text.length
    if (next) {
      // The next page's anchor, when it's the line right above its comment, starts that page.
      const at = next.index ?? text.length
      const anchor = text.lastIndexOf('\n<a id=', at)
      const oneLine = anchor >= start && !text.slice(anchor + 1, at - 1).includes('\n')
      end = oneLine ? anchor + 1 : at
    }
    return { start, end }
  }
  return null
}

/**
 * Pages of a chapter replaced by new text where their text is still the old: an agent's
 * accepted edits, or recorded ones replayed. Returns where lines changed, for moving flags.
 */
export function splicePages(
  text: string,
  pages: readonly { pdfPage: number; oldText: string; newText: string }[],
): { text: string; edits: OverrideEdit[]; applied: number } {
  let out = text
  const edits: OverrideEdit[] = []
  let applied = 0
  for (const p of [...pages].sort((a, b) => a.pdfPage - b.pdfPage)) {
    const span = pageSpan(out, p.pdfPage)
    if (!span || out.slice(span.start, span.end) !== p.oldText) continue
    edits.push({
      line: out.slice(0, span.start).split('\n').length - 1,
      oldLines: p.oldText.split('\n').length,
      newLines: p.newText.split('\n').length,
    })
    out = out.slice(0, span.start) + p.newText + out.slice(span.end)
    applied++
  }
  return { text: out, edits, applied }
}
