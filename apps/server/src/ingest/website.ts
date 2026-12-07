/**
 * Books from websites: fetch a page (or the pages its contents link to), clean the HTML down to
 * its text, split it into chapters and turn each into Markdown in the transcription layout
 * `addBookChapters` reads. A single long page with several `<h1>`s (a pandoc book like Beej's
 * guides) is a chapter per `<h1>`; a contents page linking to pages beside it is a chapter per
 * page.
 */
import { extname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Element, ElementContent, Nodes, Parents, Root, RootContent, Text } from 'hast'
import { select, selectAll } from 'hast-util-select'
import { toText } from 'hast-util-to-text'
import rehypeParse from 'rehype-parse'
import rehypeRemark, { type Options as RehypeRemarkOptions } from 'rehype-remark'
import remarkGfm from 'remark-gfm'
import remarkStringify from 'remark-stringify'
import { unified } from 'unified'
import { addBookChapters } from '../books/add.ts'
import { slugify } from '../books/split.ts'
import { assertNewSourceId, deleteSource, getSource, type OwnedDirs } from '../registry.ts'
import { removeIngestJob, writeTranscriptionFolder } from '../sources/books.ts'

// ---------------------------------------------------------------------------------------------
// Fetching

export type Fetched = { url: string; contentType: string; body: Uint8Array }
/** Fetches a URL, following redirects; `url` is where it ended up. Throws on a failed status. */
export type Fetcher = (url: string, opts: { maxBytes: number }) => Promise<Fetched>

export const MAX_PAGE_BYTES = 20 * 1024 * 1024
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_IMAGES = 400
/** Chapter numbers are two digits, from 01. */
const MAX_CHAPTERS = 99
const FETCH_TIMEOUT_MS = 30_000
const CONCURRENCY = 4

export const fetchUrl: Fetcher = async (url, { maxBytes }) => {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'User-Agent': 'Corvus (website import)', Accept: 'text/html,*/*;q=0.8' },
  })
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`.trim())
  const length = Number(res.headers.get('content-length') ?? '0')
  if (length > maxBytes) throw new Error(`${url} is larger than ${maxBytes / 1024 / 1024} MB`)
  const body = new Uint8Array(await res.arrayBuffer())
  if (body.byteLength > maxBytes) {
    throw new Error(`${url} is larger than ${maxBytes / 1024 / 1024} MB`)
  }
  return { url: res.url || url, contentType: res.headers.get('content-type') ?? '', body }
}

/** An http(s) URL without its fragment, or why it can't be imported. */
export function checkSiteUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return { ok: false, error: `Not a URL: ${raw}` }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: 'Only http and https websites can be imported' }
  }
  url.hash = ''
  return { ok: true, url: url.href }
}

function decodeHtml(page: Fetched): string {
  const charset = /charset=([^;\s]+)/i.exec(page.contentType)?.[1]?.replace(/["']/g, '')
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(page.body)
  } catch {
    return new TextDecoder('utf-8').decode(page.body)
  }
}

function isHtml(page: Fetched): boolean {
  const type = page.contentType.toLowerCase()
  if (type.includes('html')) return true
  if (type !== '') return false
  const head = new TextDecoder('utf-8').decode(page.body.subarray(0, 512)).toLowerCase()
  return head.includes('<html') || head.includes('<!doctype html')
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length)
  let next = 0
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++
      const item = items[i]
      if (item !== undefined) out[i] = await fn(item, i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

// ---------------------------------------------------------------------------------------------
// Walking the tree

function isElement(node: Nodes | undefined): node is Element {
  return node?.type === 'element'
}

function classes(node: Element): string[] {
  return (prop(node, 'className') ?? '').split(/\s+/).filter(Boolean)
}

function prop(node: Element, name: string): string | null {
  const value = node.properties[name]
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.join(' ')
  return null
}

/** Removes every element `drop` matches, anywhere under `node`. */
function removeWhere(node: Parents, drop: (el: Element) => boolean): void {
  node.children = node.children.filter((child) => !(isElement(child) && drop(child)))
  for (const child of node.children) if (isElement(child)) removeWhere(child, drop)
}

/** Replaces each element `swap` returns a value for, anywhere under `node`. */
function replaceWhere(node: Parents, swap: (el: Element) => ElementContent[] | null): void {
  const out: ElementContent[] = []
  for (const child of node.children) {
    if (!isElement(child)) {
      if (child.type !== 'doctype') out.push(child)
      continue
    }
    const replaced = swap(child)
    if (replaced) {
      out.push(...replaced)
    } else {
      replaceWhere(child, swap)
      out.push(child)
    }
  }
  node.children = out
}

const text = (value: string): Text => ({ type: 'text', value })
const el = (tagName: string, properties: Element['properties'], children: ElementContent[]) =>
  ({ type: 'element', tagName, properties, children }) satisfies Element

const HEADING = /^h[1-6]$/
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'center',
  'details',
  'dialog',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
])
/** Wrappers opened up when they hold a heading, so chapters and sections can split there. */
const CONTAINERS = new Set(['article', 'center', 'div', 'header', 'hgroup', 'main', 'section'])

function hasHeading(node: Element): boolean {
  return node.children.some((c) => isElement(c) && (HEADING.test(c.tagName) || hasHeading(c)))
}

/** The content's top-level blocks: wrappers holding headings opened up, stray inline runs in `<p>`s. */
function flattenBlocks(children: readonly RootContent[] | readonly ElementContent[]): Element[] {
  const out: Element[] = []
  let inline: ElementContent[] = []
  const flush = () => {
    if (inline.some((n) => n.type !== 'text' || n.value.trim() !== '')) {
      out.push(el('p', {}, inline))
    }
    inline = []
  }
  for (const child of children) {
    if (child.type === 'comment' || child.type === 'doctype') continue
    if (!isElement(child)) {
      if (child.type === 'text') inline.push(child)
      continue
    }
    if (!BLOCK_TAGS.has(child.tagName)) {
      inline.push(child)
      continue
    }
    flush()
    if (CONTAINERS.has(child.tagName) && hasHeading(child)) {
      out.push(...flattenBlocks(child.children))
    } else {
      out.push(child)
    }
  }
  flush()
  return out
}

// ---------------------------------------------------------------------------------------------
// Cleaning a page

const LANGUAGE_SKIP = new Set(['sourcecode', 'numbersource', 'numberlines', 'default', 'highlight'])

/** A code block's language from its classes: `language-c`, `lang-c`, or pandoc's `sourceCode c`. */
function codeLanguage(nodes: readonly Element[]): string | null {
  for (const node of nodes) {
    for (const c of classes(node)) {
      const m = /^(?:language|lang|highlight-source)-([\w+#.-]+)$/i.exec(c)
      if (m?.[1]) return m[1].toLowerCase()
    }
  }
  for (const node of nodes) {
    const cs = classes(node)
    if (!cs.some((c) => c.toLowerCase() === 'sourcecode')) continue
    const lang = cs.find((c) => !LANGUAGE_SKIP.has(c.toLowerCase()))
    if (lang) return lang.toLowerCase()
  }
  return null
}

/** TeX in a math span: plain text when it's only a number or letter, else inline code. */
function mathContent(tex: string): ElementContent[] {
  const bare = tex
    .trim()
    .replace(/^\\\(|\\\)$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/^\$+|\$+$/g, '')
    .trim()
  if (/^[\w.,+\-−= ]+$/.test(bare)) return [text(bare)]
  return [el('code', {}, [text(bare)])]
}

type Footnote = { id: string; body: Element[]; plain: string }

/**
 * Pandoc-style endnotes (`[role=doc-endnotes]`, `.footnotes`), taken out of the page, by their
 * absolute URL (`page#fn3`): a split book keeps every note on its last page.
 */
function takeFootnotes(content: Element, pageUrl: string): Map<string, Footnote> {
  const notes = new Map<string, Footnote>()
  const isEndnotes = (node: Element) =>
    prop(node, 'role') === 'doc-endnotes' ||
    classes(node).includes('footnotes') ||
    (node.tagName === 'section' && prop(node, 'id') === 'footnotes')
  for (const section of selectAll('*', content).filter(isEndnotes)) {
    for (const li of selectAll('li[id]', section)) {
      const id = prop(li, 'id')
      if (!id) continue
      removeWhere(li, (node) => {
        const role = prop(node, 'role')
        return (
          role === 'doc-backlink' ||
          classes(node).includes('footnote-back') ||
          classes(node).includes('footnote-backref')
        )
      })
      notes.set(`${withoutHash(pageUrl)}#${id}`, {
        id,
        body: flattenBlocks(li.children),
        plain: toText(li).trim(),
      })
    }
  }
  removeWhere(content, isEndnotes)
  return notes
}

export type ParsedPage = {
  url: string
  title: string
  author: string
  /** The page's content, as top-level blocks. */
  blocks: Element[]
  footnotes: Map<string, Footnote>
  /** Every fragment (`#id`) some link in the page points at, on this page or another. */
  targets: Set<string>
  /** Links out of the page in document order, absolute, without fragments (for crawling). */
  links: string[]
}

const DROP_TAGS = new Set([
  'button',
  'canvas',
  'dialog',
  'embed',
  'footer',
  'form',
  'iframe',
  'input',
  'link',
  'meta',
  'nav',
  'noscript',
  'object',
  'script',
  'select',
  'style',
  'svg',
  'template',
  'textarea',
])

function withoutHash(url: string): string {
  const u = new URL(url)
  u.hash = ''
  return u.href
}

/** Parses a page and cleans it down to its content blocks. */
export function parsePage(html: string, pageUrl: string): ParsedPage {
  const tree: Root = unified().use(rehypeParse).parse(html)
  const body = select('body', tree) ?? el('body', {}, [])

  const links: string[] = []
  for (const a of selectAll('a[href]', body)) {
    const href = prop(a, 'href')
    if (!href || href.startsWith('#')) continue
    try {
      const u = new URL(href, pageUrl)
      if (u.protocol === 'http:' || u.protocol === 'https:') links.push(withoutHash(u.href))
    } catch {
      // Not a URL.
    }
  }

  const titleBlock = select('#title-block-header', body)
  const titleEl =
    (titleBlock && select('.title', titleBlock)) ??
    select('h1.title', body) ??
    select('title', tree)
  const metaAuthor = select('meta[name="author"]', tree)
  const authorEl = titleBlock ? select('.author', titleBlock) : undefined
  const author = (metaAuthor && prop(metaAuthor, 'content')) ?? (authorEl ? toText(authorEl) : '')
  const firstH1 = select('h1', body)
  const title = (titleEl ? toText(titleEl) : firstH1 ? toText(firstH1) : '').replace(/\s+/g, ' ')

  const content =
    select('main', body) ?? select('[role="main"]', body) ?? select('article', body) ?? body

  // Code blocks first, before anything below reads ids or links inside them.
  replaceWhere(content, (node) => {
    if (node.tagName !== 'pre') return null
    const code = select('code', node)
    const wrappers = [node, ...(code ? [code] : [])]
    const lang = codeLanguage(wrappers)
    const source = toText(node, { whitespace: 'pre' }).replace(/\n+$/, '')
    return [
      el('pre', {}, [el('code', lang ? { className: [`language-${lang}`] } : {}, [text(source)])]),
    ]
  })
  // Pandoc's numbered code blocks sit in a div whose id nothing needs.
  removeWhere(content, (node) => {
    if (titleBlock && node === titleBlock) return true
    if (DROP_TAGS.has(node.tagName)) return true
    const id = prop(node, 'id')
    if (id === 'TOC' || id === 'toc' || id === 'title-block-header') return true
    if (prop(node, 'role') === 'navigation') return true
    if (node.tagName === 'header' && !hasHeading(node)) return true
    const cs = classes(node)
    return cs.includes('header-section-number') || cs.includes('toc-section-number')
  })
  replaceWhere(content, (node) =>
    node.tagName === 'span' && classes(node).includes('math') ? mathContent(toText(node)) : null,
  )

  const footnotes = takeFootnotes(content, pageUrl)
  const targets = new Set<string>()
  for (const a of selectAll('a[href]', content)) {
    const href = prop(a, 'href') ?? ''
    const hash = href.indexOf('#')
    if (hash !== -1 && hash < href.length - 1) targets.add(decodeFragment(href.slice(hash + 1)))
  }

  return {
    url: pageUrl,
    title,
    author: author.replace(/\s+/g, ' ').trim(),
    blocks: withoutNavigation(flattenBlocks(content.children)),
    footnotes,
    targets,
    links,
  }
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

const NAV_WORD =
  /^(?:prev(?:ious)?(?: page| chapter)?|next(?: page| chapter)?|(?:table of )?contents|toc|up|home|index|top|back)$/i

/** Text outside links. */
function textOutsideLinks(node: ElementContent): string {
  if (node.type === 'text') return node.value
  if (!isElement(node) || node.tagName === 'a') return ''
  return node.children.map(textOutsideLinks).join('')
}

/** A bar of links like `Prev | Contents | Next`: nothing but navigation words and separators. */
function isNavigation(block: Element): boolean {
  const links = selectAll('a', block)
  if (links.length === 0) return false
  const words = links.map((a) =>
    toText(a)
      .replace(/[«»‹›←→<>]/g, '')
      .trim(),
  )
  if (!words.every((w) => w === '' || NAV_WORD.test(w))) return false
  return /^[\s|·•/\\()[\]«»‹›←→<>–—-]*$/.test(block.children.map(textOutsideLinks).join(''))
}

/** Blocks without navigation bars, and without the rules left at either end or doubled up. */
function withoutNavigation(blocks: readonly Element[]): Element[] {
  const out: Element[] = []
  for (const block of blocks) {
    if (isNavigation(block)) continue
    if (block.tagName === 'hr' && (out.length === 0 || out.at(-1)?.tagName === 'hr')) continue
    out.push(block)
  }
  while (out.at(-1)?.tagName === 'hr') out.pop()
  return out
}

/** The text of a page's content that isn't link text: how much a contents page says itself. */
function ownText(blocks: readonly Element[]): number {
  let total = 0
  const walk = (node: ElementContent) => {
    if (node.type === 'text') total += node.value.trim().length
    if (isElement(node) && node.tagName !== 'a') node.children.forEach(walk)
  }
  blocks.forEach(walk)
  return total
}

// ---------------------------------------------------------------------------------------------
// Chapters

export type PageChapter = {
  page: ParsedPage
  title: string
  /** The `<h1>` that opens it, or null when the chapter is a page without one. */
  heading: Element | null
  blocks: Element[]
}

function headingText(node: Element): string {
  return toText(node).replace(/\s+/g, ' ').trim()
}

/** A page's chapters: one per `<h1>` when it has several, else the whole page. */
export function pageChapters(page: ParsedPage): PageChapter[] {
  const h1s = page.blocks.filter((b) => b.tagName === 'h1')
  if (h1s.length < 2) {
    const heading = h1s[0] ?? null
    const blocks = heading ? page.blocks.filter((b) => b !== heading) : page.blocks
    return [{ page, title: heading ? headingText(heading) : page.title, heading, blocks }]
  }
  const chapters: PageChapter[] = []
  let current: PageChapter | null = null
  const lead: Element[] = []
  for (const block of page.blocks) {
    if (block.tagName === 'h1') {
      current = { page, title: headingText(block), heading: block, blocks: [] }
      chapters.push(current)
    } else if (current) {
      current.blocks.push(block)
    } else {
      lead.push(block)
    }
  }
  // Text before the first chapter (a preface without a heading) is a chapter of its own.
  if (ownText(lead) > 200)
    chapters.unshift({ page, title: page.title, heading: null, blocks: lead })
  return chapters.filter((c) => c.blocks.length > 0)
}

// ---------------------------------------------------------------------------------------------
// Markdown

type Handlers = NonNullable<RehypeRemarkOptions['handlers']>

const FNREF = 'corvus-fnref'
const handlers: Handlers = {
  [FNREF]: (_state, node) => {
    const label = isElement(node) ? (prop(node, 'dataLabel') ?? '') : ''
    return { type: 'footnoteReference', identifier: label, label }
  },
}

const toMarkdown = unified().use(rehypeRemark, { handlers }).use(remarkGfm).use(remarkStringify, {
  bullet: '-',
  emphasis: '*',
  strong: '*',
  fence: '`',
  fences: true,
  listItemIndent: 'one',
  rule: '-',
})

function blockMarkdown(nodes: readonly ElementContent[]): string {
  const root: Root = { type: 'root', children: [...nodes] }
  const mdast = toMarkdown.runSync(root)
  return toMarkdown.stringify(mdast).trim()
}

export type ChapterImage = { url: string; name: string }
export type ImageFile = { name: string; data: Uint8Array }

/** What a book's links point at, across all its pages. */
export type LinkContext = {
  /** Other pages of the book by URL, to their chapter's anchor. */
  pages: ReadonlyMap<string, string>
  /** Footnotes by absolute URL (`page#fn3`). */
  footnotes: ReadonlyMap<string, Footnote>
  /** Fragments some link points at: the ids that get an anchor. */
  targets: ReadonlySet<string>
}

/** The link context of a book made of these pages and chapters. */
export function linkContext(
  pages: readonly ParsedPage[],
  chapters: readonly PageChapter[],
): LinkContext {
  const anchors = new Map<string, string>()
  if (pages.length > 1) {
    for (const chapter of chapters) {
      const url = withoutHash(chapter.page.url)
      if (!anchors.has(url)) anchors.set(url, chapterAnchor(chapter))
    }
  }
  return {
    pages: anchors,
    footnotes: new Map(pages.flatMap((p) => [...p.footnotes])),
    targets: new Set(pages.flatMap((p) => [...p.targets])),
  }
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif'])

/** The images a chapter shows, by absolute URL, each with the file name it gets in the book. */
export function chapterImages(chapter: PageChapter): ChapterImage[] {
  const out: ChapterImage[] = []
  const seen = new Set<string>()
  for (const block of chapter.blocks) {
    for (const img of selectAll('img[src]', block)) {
      const src = prop(img, 'src') ?? ''
      let url: string
      try {
        url = new URL(src, chapter.page.url).href
      } catch {
        continue
      }
      if (!/^https?:/.test(url) || seen.has(url)) continue
      seen.add(url)
      const ext = extname(new URL(url).pathname).toLowerCase()
      const n = String(out.length + 1).padStart(3, '0')
      out.push({ url, name: `figure-${n}${IMAGE_EXT.has(ext) ? ext : ''}` })
    }
  }
  return out
}

/** Elements with an id at or under `node`. */
function idsIn(node: Element): string[] {
  const ids: string[] = []
  const id = prop(node, 'id')
  if (id) ids.push(id)
  for (const child of node.children) if (isElement(child)) ids.push(...idsIn(child))
  return ids
}

const anchorLine = (id: string) => `<a id="${id}"></a>`
const ANCHOR_ID = /^[^"\s<>]+$/

/**
 * A chapter as Markdown: its title, a note saying where it came from, then its blocks, each with
 * the anchors links point at above it. `images` maps image URLs to the files saved for them;
 * an image that wasn't saved keeps its URL.
 */
export function chapterMarkdown(
  chapter: PageChapter,
  input: {
    chapterId: string
    images: ReadonlyMap<string, string>
    links: LinkContext
    importedAt: string
  },
): string {
  const { page } = chapter
  const pageUrl = withoutHash(page.url)
  const anchorsAbove = (node: Element, always: boolean): string[] =>
    idsIn(node).filter(
      (id, i, all) =>
        ANCHOR_ID.test(id) &&
        all.indexOf(id) === i &&
        ((always && i === 0) || input.links.targets.has(id)),
    )

  const rewrite = (node: Element): void => {
    replaceWhere(node, (child) => {
      if (child.tagName === 'a') {
        const href = prop(child, 'href') ?? ''
        const key = footnoteKey(href, page.url)
        const note = key ? input.links.footnotes.get(key) : undefined
        if (key && note) return [el(FNREF, { dataKey: key, dataLabel: note.id }, [])]
        child.properties.href = linkTarget(href, pageUrl, input.links)
        return null
      }
      if (child.tagName === 'img') {
        const src = prop(child, 'src') ?? ''
        let url = src
        try {
          url = new URL(src, page.url).href
        } catch {
          // Leave it.
        }
        const name = input.images.get(url)
        child.properties.src = name ? `../assets/${input.chapterId}/${name}` : url
        return null
      }
      return null
    })
  }

  const out: string[] = []
  if (chapter.heading) {
    const ids = anchorsAbove(chapter.heading, true)
    if (ids.length > 0) out.push(ids.map(anchorLine).join('\n'))
  }
  out.push(`# ${escapeHeading(chapter.title || 'Untitled')}`)
  out.push(`> Imported from <${page.url}> on ${input.importedAt.slice(0, 10)}.`)

  const emitted = new Set<string>()
  for (const block of chapter.blocks) {
    const copy = structuredClone(block)
    const ids = anchorsAbove(copy, HEADING.test(copy.tagName))
    rewrite(copy)
    dropRedundantNotes(copy, input.links.footnotes)
    const md = blockMarkdown([copy])
    if (!md) continue
    if (ids.length > 0) out.push(ids.map(anchorLine).join('\n'))
    out.push(md)
    // Each footnote follows the block that cites it, so it stays in that block's section file.
    for (const ref of selectAll(FNREF, copy)) {
      const note = input.links.footnotes.get(prop(ref, 'dataKey') ?? '')
      if (!note || emitted.has(note.id)) continue
      emitted.add(note.id)
      const body = note.body.map((b) => structuredClone(b))
      body.forEach(rewrite)
      const [head = '', ...rest] = blockMarkdown(body).split('\n')
      out.push(`[^${note.id}]: ${head}${rest.map((l) => (l ? `\n    ${l}` : '\n')).join('')}`)
    }
  }
  return `${out.join('\n\n')}\n`
}

function footnoteKey(href: string, pageUrl: string): string | null {
  if (!href.includes('#')) return null
  try {
    const u = new URL(href, pageUrl)
    return `${withoutHash(u.href)}#${decodeFragment(u.hash.slice(1))}`
  } catch {
    return null
  }
}

/**
 * Drops footnote refs whose note is just the URL of the link right before them (pandoc's print
 * URLs), and the `<sup>` a page wraps a ref in.
 */
function dropRedundantNotes(node: Element, notes: ReadonlyMap<string, Footnote>): void {
  const kept: ElementContent[] = []
  for (const child of node.children) {
    if (isElement(child) && child.tagName === FNREF) {
      const note = notes.get(prop(child, 'dataKey') ?? '')
      const before = [...kept].reverse().find((n) => n.type !== 'text' || n.value.trim() !== '')
      const href = isElement(before) && before.tagName === 'a' ? prop(before, 'href') : null
      if (note && href && sameUrl(href, note.plain)) continue
    }
    // A ref the page wrapped in <sup>: the <sup> goes, the ref stays unless it's redundant.
    if (
      isElement(child) &&
      child.tagName === 'sup' &&
      child.children.length === 1 &&
      isElement(child.children[0]) &&
      child.children[0].tagName === FNREF
    ) {
      const ref = child.children[0]
      const note = notes.get(prop(ref, 'dataKey') ?? '')
      const before = [...kept].reverse().find((n) => n.type !== 'text' || n.value.trim() !== '')
      const href = isElement(before) && before.tagName === 'a' ? prop(before, 'href') : null
      if (note && href && sameUrl(href, note.plain)) continue
      kept.push(ref)
      continue
    }
    if (isElement(child)) dropRedundantNotes(child, notes)
    kept.push(child)
  }
  node.children = kept
}

function sameUrl(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\/+$/, '')
  return norm(a) === norm(b)
}

/** Where a link in the book goes: `#id` within the book where it can, else an absolute URL. */
function linkTarget(href: string, pageUrl: string, links: LinkContext): string {
  if (href.startsWith('#')) return href
  let u: URL
  try {
    u = new URL(href, pageUrl)
  } catch {
    return href
  }
  const base = withoutHash(u.href)
  const local = base === pageUrl ? '' : links.pages.get(base)
  if (local !== undefined) {
    if (u.hash.length > 1) return u.hash
    return local ? `#${local}` : '#'
  }
  return u.href
}

function escapeHeading(title: string): string {
  return title
    .replace(/\s+/g, ' ')
    .replace(/^([#>\-+*]|\d+[.)])/, '\\$1')
    .trim()
}

// ---------------------------------------------------------------------------------------------
// Importing a site

export type SiteChapterFile = {
  number: string
  title: string
  file: string
  text: string
  figures: ImageFile[]
}

export type ImportedSite = {
  url: string
  title: string
  author: string
  chapters: SiteChapterFile[]
  /** Pages and images that couldn't be fetched, and other things left out. */
  warnings: string[]
}

/** The folder a URL's pages are under: `https://x/guide/html/` for `…/html/index.html`. */
function siteDir(url: string): string {
  const u = new URL(url)
  u.hash = ''
  u.search = ''
  u.pathname = u.pathname.replace(/[^/]*$/, '')
  return u.href
}

const PAGE_EXT = new Set(['', '.html', '.htm', '.xhtml', '.php', '.asp', '.aspx'])

/** Links from a contents page to pages under its folder, in order, once each. */
export function crawlTargets(page: ParsedPage): string[] {
  const dir = siteDir(page.url)
  const self = withoutHash(page.url)
  const seen = new Set<string>([self, dir, `${dir}index.html`, `${dir}index.htm`])
  const out: string[] = []
  for (const link of page.links) {
    const u = new URL(link)
    u.search = ''
    const href = u.href
    if (!href.startsWith(dir) || seen.has(href)) continue
    if (!PAGE_EXT.has(extname(u.pathname).toLowerCase())) continue
    seen.add(href)
    out.push(href)
  }
  return out
}

/**
 * Fetches a website and turns it into chapter files: a long page with several `<h1>`s is split
 * at them; a page linking to two or more pages under its own folder is a contents page, and each
 * page it links to becomes a chapter (the contents page too, when it says much itself).
 */
export async function importSite(
  rawUrl: string,
  opts: { fetcher?: Fetcher; now?: Date } = {},
): Promise<ImportedSite> {
  const checked = checkSiteUrl(rawUrl)
  if (!checked.ok) throw new Error(checked.error)
  const fetcher = opts.fetcher ?? fetchUrl
  const importedAt = (opts.now ?? new Date()).toISOString()
  const warnings: string[] = []

  const first = await fetcher(checked.url, { maxBytes: MAX_PAGE_BYTES })
  if (!isHtml(first)) throw new Error(`${checked.url} isn't an HTML page`)
  const start = parsePage(decodeHtml(first), first.url)

  let pages: ParsedPage[] = [start]
  const startChapters = pageChapters(start)
  const targets = startChapters.length > 1 ? [] : crawlTargets(start)
  if (targets.length >= 2) {
    if (targets.length > MAX_CHAPTERS) {
      warnings.push(
        `Only the first ${MAX_CHAPTERS} of ${targets.length} linked pages were imported`,
      )
    }
    const fetched = await mapLimit(targets.slice(0, MAX_CHAPTERS), CONCURRENCY, async (url) => {
      try {
        const page = await fetcher(url, { maxBytes: MAX_PAGE_BYTES })
        if (!isHtml(page)) {
          warnings.push(`Skipped ${url}: not an HTML page`)
          return null
        }
        return parsePage(decodeHtml(page), page.url)
      } catch (err) {
        warnings.push(`Skipped ${url}: ${err instanceof Error ? err.message : String(err)}`)
        return null
      }
    })
    const linked = fetched.filter((p): p is ParsedPage => p !== null)
    pages = ownText(start.blocks) > 500 ? [start, ...linked] : linked
  }

  let chapters = pages.flatMap(pageChapters)
  if (chapters.length > MAX_CHAPTERS) {
    warnings.push(`Only the first ${MAX_CHAPTERS} of ${chapters.length} chapters were imported`)
    chapters = chapters.slice(0, MAX_CHAPTERS)
  }
  if (chapters.length === 0) throw new Error(`Found no text on ${checked.url}`)

  const links = linkContext(pages, chapters)

  let imageBudget = MAX_IMAGES
  const files: SiteChapterFile[] = []
  for (const [i, chapter] of chapters.entries()) {
    const number = String(i + 1).padStart(2, '0')
    const chapterId = `ch${number}`
    const wanted = chapterImages(chapter).slice(0, Math.max(0, imageBudget))
    imageBudget -= wanted.length
    const figures: ImageFile[] = []
    const names = new Map<string, string>()
    await mapLimit(wanted, CONCURRENCY, async (image) => {
      try {
        const got = await fetcher(image.url, { maxBytes: MAX_IMAGE_BYTES })
        const name = extname(image.name)
          ? image.name
          : `${image.name}${extForType(got.contentType) ?? '.png'}`
        figures.push({ name, data: got.body })
        names.set(image.url, name)
      } catch (err) {
        warnings.push(`Image ${image.url}: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
    figures.sort((a, b) => a.name.localeCompare(b.name))
    const textMd = chapterMarkdown(chapter, { chapterId, images: names, links, importedAt })
    const slug = slugify(chapter.title).slice(0, 60).replace(/-+$/, '') || 'chapter'
    files.push({
      number,
      title: chapter.title,
      file: `${number}-${slug}.md`,
      text: textMd,
      figures,
    })
  }

  return {
    url: first.url,
    title: start.title || new URL(first.url).hostname,
    author: start.author,
    chapters: files,
    warnings,
  }
}

function chapterAnchor(chapter: PageChapter): string {
  const id = chapter.heading ? prop(chapter.heading, 'id') : null
  if (id && ANCHOR_ID.test(id)) return id
  return slugify(chapter.title) || 'chapter'
}

function extForType(contentType: string): string | null {
  const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'image/avif': '.avif',
  }
  return map[type] ?? null
}

// ---------------------------------------------------------------------------------------------
// Adding the book

export type WebsiteBookResult = {
  id: string
  title: string
  chapters: string[]
  warnings: string[]
}

/**
 * Imports a website as a new book: its chapters are written to a transcription folder under
 * `<data dir>/ingest/`, split and indexed like any book, and the folder is removed. A book that
 * fails part-way is removed again.
 */
export async function addWebsiteBook(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    url: string
    /** The book's title; the page's title when left out. */
    title?: string
    dataDir: string
    dirs: OwnedDirs
    fetcher?: Fetcher
    now?: Date
  },
): Promise<WebsiteBookResult> {
  if (!BOOK_ID.test(input.id)) throw new Error('A book id is lowercase letters, digits and -')
  assertNewSourceId(db, input.id, input.notebookId)
  const site = await importSite(input.url, { fetcher: input.fetcher, now: input.now })
  const title = input.title?.trim() || site.title
  const written = await writeTranscriptionFolder(input.dataDir, site.chapters)
  try {
    const added = await addBookChapters(db, {
      id: input.id,
      notebookId: input.notebookId,
      folder: written.folder,
      chapters: site.chapters.map((c) => c.number),
      title,
      author: site.author,
      booksDir: input.dirs.booksDir,
      origin: { kind: 'website', url: site.url },
    })
    return { id: input.id, title, chapters: added.chapters, warnings: site.warnings }
  } catch (err) {
    if (getSource(db, input.id)?.notebookId === input.notebookId) {
      await deleteSource(db, input.id, input.dirs).catch(() => {})
    }
    throw err
  } finally {
    await removeIngestJob(input.dataDir, written.id).catch(() => {})
  }
}

const BOOK_ID = /^[a-z0-9][a-z0-9-]*$/
