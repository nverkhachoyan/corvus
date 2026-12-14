import { createHash } from 'node:crypto'

export type BlockKind = 'heading' | 'code' | 'list' | 'quote' | 'other'

type Block = {
  start: number
  end: number
  kind: BlockKind
  level: number | null
  title: string | null
  text: string
}

export type MarkedBlock = Block & { id: string; hash: string }

/** Split point for a headingless chapter; `title` lives only in `book.yaml`, never in the text. */
export type SectionSplit = {
  block: string
  title: string
}

type ChapterPart = {
  start: number
  end: number
  text: string
  heading: MarkedBlock | null
  title?: string
  generated?: boolean
  slug: string
  blocks: MarkedBlock[]
  anchors: string[]
  pages: string | null
}

export type SplitChapter = {
  title: string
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

// Preserves line endings so joining lines reproduces the original byte-for-byte.
export function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

const bare = (line: string): string => line.replace(/\r?\n$/, '')

export function isUnmarked(line: string): boolean {
  const l = bare(line)
  return BLANK.test(l) || ANCHOR.test(l) || COMMENT.test(l)
}

// Line-based CommonMark block scanner; anchors, comments, and blank lines belong to no block.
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

export function normalizeBlock(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export function blockHash(text: string): string {
  return sha256(normalizeBlock(text)).slice(0, 16)
}

// Ids are `b` + shortest prefix (>=6 hex) of sha256(chapterId, normalizedText, occurrence) with no collisions.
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

export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// Section slugs route the Reader and key block-id reuse, so they must be unique, non-empty and never 'front'.
export function uniqueSectionSlugs(slugs: readonly string[]): string[] {
  const used = new Set<string>(['front'])
  return slugs.map((slug) => {
    const base = slug || 'section'
    let unique = base
    for (let n = 2; used.has(unique); n++) unique = `${base}-${n}`
    used.add(unique)
    return unique
  })
}

function pageRange(first: number | null, last: number | null): string | null {
  if (first === null) return null
  return last === null || last === first ? String(first) : `${first}–${last}`
}

function isContentsHeading(b: Block): boolean {
  return b.level === 2 && b.title?.trim().toLowerCase() === 'contents'
}

export function chapterHasSectionHeadings(blocks: readonly Block[]): boolean {
  return blocks.some((b) => b.level === 2 && !isContentsHeading(b))
}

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
      for (const entry of resolved) {
        const block = bodyBlocks[entry.index]
        if (!block) continue
        const prev = blocks[k + entry.index - 1]
        startAt(block, prev?.end ?? 0, null, {
          label: entry.title,
          slug: slugify(entry.title) || 'section',
          generated: true,
        })
      }
    } else {
      const body = bodyBlocks[0]
      if (body) startAt(body, blocks[k - 1]?.end ?? 0, null)
    }
  }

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
  const parts = starts.map((s, i) =>
    part(s.line, starts[i + 1]?.line ?? lines.length, s.heading, {
      label: s.label,
      slug: s.slug,
      generated: s.generated,
    }),
  )
  const slugs = uniqueSectionSlugs(parts.map((p) => p.slug))
  const sections = parts.map((p, i) => ({ ...p, slug: slugs[i] ?? p.slug }))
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

// LCS alignment by hash; a 1-for-1 gap between anchors keeps its id unless `inPlace: false`.
export function alignBlocks(
  oldHashes: readonly string[],
  newHashes: readonly string[],
  options?: { inPlace?: boolean },
): (number | null)[] {
  const n = oldHashes.length
  const m = newHashes.length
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

export type FileBlock = { id: string; hash: string; block: Block }

export function fileBlocks(text: string): FileBlock[] {
  const lines = splitLines(text)
  const out: FileBlock[] = []
  for (const block of scanBlocks(lines)) {
    const id = MARKER.exec(bare(lines[block.start - 1] ?? ''))?.[1]
    if (id) out.push({ id: `b${id}`, hash: blockHash(block.text), block })
  }
  return out
}

// Reuses prior block ids per slug; unmatched new blocks never reuse any old id so asides don't drift.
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
  // Match removed-slug blocks against added-slug blocks by exact hash LCS (preserves ids across splits/resets).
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

export function stripMarkers(text: string): string {
  return splitLines(text)
    .filter((line) => !MARKER.test(bare(line)))
    .join('')
}
