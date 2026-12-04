import type { BookChapterDto, BookSectionDto } from '@corvus/shared'
import type { BookAt, LineSpan } from '../../state/route.ts'

/**
 * A book section's Markdown as the Reader shows it. The reading copy holds a marker
 * line above each block (`<!-- b:7f3a2c -->`), the transcription's page markers
 * (`<!-- source: … book-page: 249 -->`) and `<a id>` anchors. As a remark plugin this:
 *
 * - drops each block marker and puts `data-block="b7f3a2c"` on the block after it
 * - turns each page marker into an empty element that marks where the printed page turns (the
 *   page number shows in a paragraph's actions, not in the text)
 * - turns each anchor line into an empty element `#anchor` links can scroll to
 * - leaves out one block, the section's heading, which the Reader shows as the page title (a
 *   section of a chapter with no `##` headings opens on a paragraph, which stays)
 */

type MdNode = {
  type: string
  value?: string
  children?: MdNode[]
  data?: {
    hName?: string
    hProperties?: Record<string, string | number | boolean | string[]>
  }
}

function isMdNode(value: unknown): value is MdNode {
  return typeof value === 'object' && value !== null && 'type' in value
}

const MARKER = /^<!-- b:([0-9a-f]{6,}) -->$/
const PAGE = /^<!--[\s\S]*?book-page:\s*(\d+)[\s\S]*?-->$/
const ANCHOR_OPEN = /^<a id="([^"]+)">$/

function withProperties(node: MdNode, properties: Record<string, string>): MdNode {
  return {
    ...node,
    data: { ...node.data, hProperties: { ...node.data?.hProperties, ...properties } },
  }
}

/** The ids of a paragraph made only of `<a id="…"></a>` anchors, else null. */
function anchorIds(node: MdNode): string[] | null {
  if (node.type !== 'paragraph') return null
  const ids: string[] = []
  for (const child of node.children ?? []) {
    if (child.type === 'html') {
      const id = ANCHOR_OPEN.exec(child.value ?? '')?.[1]
      if (id) ids.push(id)
      else if (child.value !== '</a>') return null
    } else if (child.type !== 'text' || (child.value ?? '').trim() !== '') {
      return null
    }
  }
  return ids.length > 0 ? ids : null
}

const pageNode = (page: string): MdNode => ({
  type: 'paragraph',
  data: { hName: 'span', hProperties: { className: ['book-page'], dataPage: page } },
  children: [],
})

const anchorNode = (id: string): MdNode => ({
  type: 'paragraph',
  data: { hName: 'span', hProperties: { className: ['book-anchor'], dataAnchor: id } },
  children: [],
})

/** The root's children with markers, page markers and anchors rewritten. */
export function bookChildren(
  children: readonly MdNode[],
  skipBlock: string | null,
  asideBlocks: ReadonlySet<string> = new Set(),
): MdNode[] {
  const out: MdNode[] = []
  let pending: string | null = null
  for (const child of children) {
    if (child.type === 'html') {
      const value = (child.value ?? '').trim()
      const marker = MARKER.exec(value)?.[1]
      if (marker) {
        pending = `b${marker}`
        continue
      }
      const page = PAGE.exec(value)?.[1]
      if (page) out.push(pageNode(page))
      continue
    }
    const ids = anchorIds(child)
    if (ids) {
      out.push(...ids.map(anchorNode))
      continue
    }
    const block = pending
    pending = null
    if (block !== null && block === skipBlock && child.type === 'heading') {
      // The skipped heading's asides go where it was: under the page title.
      if (asideBlocks.has(block)) out.push(asidesNode(block))
      continue
    }
    out.push(block ? withProperties(child, { dataBlock: block }) : child)
  }
  joinPageTurns(out)
  return placeAsides(out, asideBlocks)
}

/** Where the asides of one block render: the Markdown component fills it in. */
const asidesNode = (block: string): MdNode => ({
  type: 'paragraph',
  data: { hName: 'div', hProperties: { className: ['book-asides'], dataAsides: block } },
  children: [],
})

const hasClass = (node: MdNode, name: string): boolean => {
  const classes = node.data?.hProperties?.className
  return Array.isArray(classes) && classes.includes(name)
}

/**
 * Puts each block's asides right after it. A paragraph the page splits reads as one, so asides
 * on either half go after the second half rather than in the middle of the sentence.
 */
function placeAsides(nodes: readonly MdNode[], asideBlocks: ReadonlySet<string>): MdNode[] {
  if (asideBlocks.size === 0) return [...nodes]
  const out: MdNode[] = []
  let waiting: string[] = []
  for (const node of nodes) {
    out.push(node)
    const block = node.data?.hProperties?.dataBlock
    if (typeof block === 'string' && asideBlocks.has(block)) waiting.push(block)
    const inRun = hasClass(node, 'book-runs-on') || hasClass(node, 'book-turn')
    if (!inRun && waiting.length > 0) {
      out.push(...waiting.map(asidesNode))
      waiting = []
    }
  }
  out.push(...waiting.map(asidesNode))
  return out
}

const isAnchor = (node: MdNode): boolean => node.data?.hProperties?.dataAnchor !== undefined
const isPage = (node: MdNode): boolean => node.data?.hProperties?.dataPage !== undefined

/** The last text in a node, e.g. the words a paragraph ends on. */
function lastText(node: MdNode): string {
  const children = node.children ?? []
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i]
    if (!child) continue
    const text = child.value !== undefined ? child.value : lastText(child)
    if (text.trim() !== '') return text
  }
  return ''
}

/** Whether a paragraph stops mid-sentence: no full stop, question, colon or closing quote. */
export function runsOn(node: MdNode): boolean {
  if (node.type !== 'paragraph' || node.data?.hName) return false
  const text = lastText(node).trimEnd()
  return text !== '' && !/[.!?:;)\]"”’']$/.test(text)
}

function addClass(node: MdNode, name: string): void {
  const current = node.data?.hProperties?.className
  const classes = Array.isArray(current) ? current : []
  node.data = {
    ...node.data,
    hProperties: { ...node.data?.hProperties, className: [...classes, name] },
  }
}

/**
 * The transcription closes a paragraph where the printed page turns and opens a new one after
 * the page marker. When the first stops mid-sentence and the next is a paragraph, both are
 * marked to read as one (`book-runs-on`, `book-continued`), and the page marker and anchors
 * between them sit in the line (`book-turn`). Each keeps its own block id.
 */
function joinPageTurns(nodes: MdNode[]): void {
  for (let i = 0; i < nodes.length; i++) {
    const before = nodes[i]
    if (!before || !runsOn(before)) continue
    let j = i + 1
    for (let next = nodes[j]; next && (isAnchor(next) || isPage(next)); next = nodes[j]) j++
    const after = nodes[j]
    const between = nodes.slice(i + 1, j)
    if (after?.type !== 'paragraph' || after.data?.hName || !between.some(isPage)) {
      continue
    }
    addClass(before, 'book-runs-on')
    for (const node of between) addClass(node, 'book-turn')
    addClass(after, 'book-continued')
  }
}

export function remarkBook(options?: {
  skipBlock?: string | null
  asideBlocks?: ReadonlySet<string>
}) {
  const skipBlock = options?.skipBlock ?? null
  const asideBlocks = options?.asideBlocks ?? new Set<string>()
  return (tree: unknown): void => {
    if (isMdNode(tree) && tree.children) {
      tree.children = bookChildren(tree.children, skipBlock, asideBlocks)
    }
  }
}

/**
 * The blocks of a reading-copy file, each with its id and text, in order. `afterPage` says a
 * printed page turned since the block before it.
 */
export function markedBlocks(text: string): { id: string; text: string; afterPage: boolean }[] {
  const blocks: { id: string; text: string; afterPage: boolean }[] = []
  let current: { id: string; lines: string[]; afterPage: boolean } | null = null
  let turned = false
  const close = () => {
    if (current) {
      blocks.push({
        id: current.id,
        text: current.lines.join('\n').trimEnd(),
        afterPage: current.afterPage,
      })
    }
    current = null
  }
  for (const line of text.split('\n')) {
    const id = MARKER.exec(line)?.[1]
    if (id) {
      close()
      current = { id: `b${id}`, lines: [], afterPage: turned }
      turned = false
    } else if (PAGE.test(line.trim())) {
      close()
      turned = true
    } else if (current && (/^<a id="/.test(line) || /^<!--/.test(line))) {
      close()
    } else if (current) {
      current.lines.push(line)
    }
  }
  close()
  return blocks
}

/** Plain paragraph text, not a heading, list, quote, table, figure, code or HTML. */
const isProse = (text: string): boolean => text !== '' && !/^([#>|!<`*+-]|\d+[.)] )/.test(text)

/** Whether paragraph text stops mid-sentence, as `runsOn` reads a parsed paragraph. */
const stopsMidSentence = (text: string): boolean => !/[.!?:;)\]"”’']$/.test(text.trimEnd())

/**
 * The chapter's front matter as its contents page shows it: the transcription's source note
 * apart, and the opening paragraphs without the title or the transcription's own contents list.
 */
export function frontParts(text: string): { note: string | null; intro: string } {
  let note: string | null = null
  const intro: string[] = []
  let inContents = false
  for (const block of markedBlocks(text)) {
    if (/^# /.test(block.text)) continue
    if (/^## /.test(block.text)) {
      inContents = /^## +contents\s*$/i.test(block.text)
      if (inContents) continue
    }
    if (inContents && /^\s*[-*+] /.test(block.text)) continue
    inContents = false
    if (note === null && intro.length === 0 && block.text.startsWith('>')) {
      note = block.text
      continue
    }
    // A paragraph the printed page split reads as one, as it does in a section.
    const last = intro.at(-1)
    if (
      block.afterPage &&
      last !== undefined &&
      isProse(last) &&
      isProse(block.text) &&
      stopsMidSentence(last)
    ) {
      intro[intro.length - 1] = `${last} ${block.text}`
      continue
    }
    intro.push(block.text)
  }
  return { note, intro: intro.join('\n\n') }
}

/** `ch06/01-disks-and-disk-partitions.md` → `disks-and-disk-partitions`; the front is null. */
export function sectionSlug(file: string): string | null {
  const m = /^ch\d+\/(\d+)-([a-z0-9-]+)\.md$/.exec(file)
  return m?.[2] && m[1] !== '00' ? m[2] : null
}

/** Where a ref lands in the Reader when it names a book's file. */
export type BookTarget = {
  bookId: string
  chapter: string | null
  section: string | null
  at: BookAt | null
}

const REF = /^([a-z0-9][a-z0-9-]*):([^#]*)(?:#(?:L([1-9]\d*)(?:-L?([1-9]\d*))?|(b[0-9a-f]{6,})))?$/

export function bookTarget(ref: string, bookIds: ReadonlySet<string>): BookTarget | null {
  const m = REF.exec(ref.trim())
  if (!m) return null
  const [, bookId, path = '', start, end, block] = m
  if (!bookId || !bookIds.has(bookId)) return null
  const chapter = /^(ch\d+)(?:\/|$)/.exec(path)?.[1] ?? null
  const section = sectionSlug(path)
  let at: BookAt | null = null
  if (section && block) at = { block }
  if (section && start) {
    const lines: LineSpan = { start: Number(start), end: end ? Number(end) : Number(start) }
    if (lines.end >= lines.start) at = { lines }
  }
  return { bookId, chapter, section, at }
}

/** A figure link in a section, as a path inside the book; null when it leaves the book. */
export function figurePath(sectionFile: string, src: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('#')) return null
  const parts = sectionFile.split('/').slice(0, -1)
  let decoded: string
  try {
    decoded = decodeURI(src.split(/[?#]/)[0] ?? '')
  } catch {
    return null
  }
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else parts.push(segment)
  }
  return parts[0] === 'assets' ? parts.join('/') : null
}

/** The section of a chapter that holds an `<a id>` anchor. */
export function anchorSection(chapter: BookChapterDto, anchor: string): BookSectionDto | null {
  return chapter.sections.find((s) => s.anchors.includes(anchor)) ?? null
}

/** Where an `#anchor` link goes in a book: a section, or a chapter's front (`section` null). */
export type AnchorTarget = { chapter: string; section: string | null; file: string }

/**
 * The file of a book holding an `<a id>` anchor, looked for in the current chapter first: a
 * book from a website links across chapters (`#pointers2` from chapter 6 to chapter 11).
 */
export function anchorTarget(
  chapters: readonly BookChapterDto[],
  current: BookChapterDto,
  anchor: string,
): AnchorTarget | null {
  for (const chapter of [current, ...chapters.filter((c) => c.id !== current.id)]) {
    const section = anchorSection(chapter, anchor)
    const slug = section ? sectionSlug(section.file) : null
    if (section && slug) return { chapter: chapter.id, section: slug, file: section.file }
    if (chapter.anchors?.includes(anchor)) {
      return { chapter: chapter.id, section: null, file: chapter.front }
    }
  }
  return null
}

const SMALL_WORDS = new Set([
  'of',
  'and',
  'the',
  'a',
  'an',
  'or',
  'in',
  'on',
  'for',
  'to',
  'with',
  'from',
])

function titleCaseWords(text: string): string {
  return text
    .split(' ')
    .filter((word) => word.length > 0)
    .map((word, index) => {
      if (word === 'I/O' || word === 'UTF-8') return word
      if (index > 0 && SMALL_WORDS.has(word.toLowerCase())) return word.toLowerCase()
      return word.slice(0, 1).toUpperCase() + word.slice(1)
    })
    .join(' ')
}

/** `file-i-o-and-login` → `File I/O and Login`; `appendix-a-creating-libraries` → `Appendix A: …`. */
function humanizeSlug(rest: string): string {
  const parts = rest.replace(/(^|-)i-o(?=-|$)/g, '$1I/O').split('-')
  const tokens: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? ''
    if (part === 'utf' && parts[i + 1] === '8') {
      tokens.push('UTF-8')
      i += 1
    } else {
      tokens.push(part)
    }
  }
  const letter = tokens[1]
  if (tokens[0] === 'appendix' && letter && /^[a-z0-9]{1,2}$/.test(letter)) {
    const tail = tokens.slice(2)
    const head = `Appendix ${letter.toUpperCase()}`
    return tail.length > 0 ? `${head}: ${titleCaseWords(tail.join(' '))}` : head
  }
  return titleCaseWords(tokens.join(' '))
}

/**
 * `Chapter 6: Overview of Filesystems` → number `6` and the rest. A filename slug such as
 * `01-core-concepts` is read as words. Any other title stays whole.
 */
export function chapterLabel(title: string): { number: string | null; title: string } {
  const trimmed = title.trim()
  const chapter = /^chapter\s+(\d+)\s*[:.–-]\s*(.+)$/i.exec(trimmed)
  if (chapter?.[1] && chapter[2]) return { number: chapter[1], title: chapter[2] }
  const slug = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(trimmed)
  if (slug?.[1] && slug[2]) return { number: String(Number(slug[1])), title: humanizeSlug(slug[2]) }
  return { number: null, title: trimmed }
}

/** A chapter's name on one line: `Chapter 6 · Overview of Filesystems`, or its title alone. */
export function chapterName(title: string): string {
  const label = chapterLabel(title)
  return label.number ? `Chapter ${label.number} · ${label.title}` : label.title
}
