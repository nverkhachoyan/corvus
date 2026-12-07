import type { BookChapterDto, BookSectionDto } from '@corvus/shared/books'
import type { BookAt, LineSpan } from '../../state/route.ts'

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

function bookChildren(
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

const asidesNode = (block: string): MdNode => ({
  type: 'paragraph',
  data: { hName: 'div', hProperties: { className: ['book-asides'], dataAsides: block } },
  children: [],
})

const hasClass = (node: MdNode, name: string): boolean => {
  const classes = node.data?.hProperties?.className
  return Array.isArray(classes) && classes.includes(name)
}

// Defer asides on page-split paragraphs until after the continuation half so they don't break a sentence.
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

function runsOn(node: MdNode): boolean {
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

// Rejoin paragraphs split across a printed page marker while keeping each half's block id.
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

// Keeps markers and page turns while dropping the chapter title, transcription TOC, and leading source note.
export function frontCopy(text: string): string {
  const out: string[] = []
  let block: string[] | null = null
  let inContents = false
  let opened = false
  const keep = (lines: readonly string[]): boolean => {
    const body = lines.slice(1).join('\n').trim()
    if (/^# /.test(body)) return false
    if (/^## /.test(body)) {
      inContents = /^## +contents\s*$/i.test(body)
      if (inContents) return false
    }
    if (inContents && /^\s*[-*+] /.test(body)) return false
    inContents = false
    if (!opened && body.startsWith('>')) return false
    opened = true
    return true
  }
  const close = () => {
    if (block && keep(block)) out.push(...block)
    block = null
  }
  for (const line of text.split('\n')) {
    if (MARKER.test(line)) {
      close()
      block = [line]
    } else if (block && (PAGE.test(line.trim()) || /^<a id="/.test(line) || /^<!--/.test(line))) {
      close()
      out.push(line)
    } else if (block) {
      block.push(line)
    } else {
      out.push(line)
    }
  }
  close()
  return out.join('\n').trim()
}

export function sectionSlug(file: string): string | null {
  const m = /^ch\d+\/(\d+)-([a-z0-9-]+)\.md$/.exec(file)
  return m?.[2] && m[1] !== '00' ? m[2] : null
}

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

export function anchorSection(chapter: BookChapterDto, anchor: string): BookSectionDto | null {
  return chapter.sections.find((s) => s.anchors.includes(anchor)) ?? null
}

export type AnchorTarget = { chapter: string; section: string | null; file: string }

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

export function chapterLabel(title: string): { number: string | null; title: string } {
  const trimmed = title.trim()
  const chapter = /^chapter\s+(\d+)\s*[:.–-]\s*(.+)$/i.exec(trimmed)
  if (chapter?.[1] && chapter[2]) return { number: chapter[1], title: chapter[2] }
  const slug = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(trimmed)
  if (slug?.[1] && slug[2]) return { number: String(Number(slug[1])), title: humanizeSlug(slug[2]) }
  return { number: null, title: trimmed }
}

export function chapterName(title: string): string {
  const label = chapterLabel(title)
  return label.number ? `Chapter ${label.number} · ${label.title}` : label.title
}
