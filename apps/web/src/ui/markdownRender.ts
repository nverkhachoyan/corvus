import type {
  Definition,
  FootnoteDefinition,
  ImageReference,
  LinkReference,
  List,
  ListItem,
  Nodes,
  Parents,
  Root,
  TableRow,
} from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { normalizeUri } from 'micromark-util-sanitize-uri'
import { type CSSProperties, createElement, Fragment, type ReactNode } from 'react'

// Renders mdast straight to React, giving the same elements and attributes as react-markdown
// (remark-rehype, then hast-util-to-jsx-runtime) without the HTML tree in between.

type PropertyValue = string | number | boolean | string[]
type Properties = Record<string, PropertyValue | undefined>

declare module 'mdast' {
  interface Data {
    hName?: string
    hProperties?: Properties
  }
}

type HText = { type: 'text'; value: string }
type HElement = { type: 'element'; tagName: string; properties: Properties; children: HNode[] }
type HNode = HText | HElement

export type MarkdownTransform = (tree: Root) => void

export type MarkdownElementProps = {
  children?: ReactNode
  className?: string
  style?: CSSProperties
  [attribute: string]: unknown
}

export type MarkdownComponents = Partial<Record<string, (props: MarkdownElementProps) => ReactNode>>

export type UrlTransform = (url: string) => string

const SAFE_PROTOCOL = /^(https?|ircs?|mailto|xmpp)$/i

export function defaultUrlTransform(value: string): string {
  const colon = value.indexOf(':')
  const questionMark = value.indexOf('?')
  const numberSign = value.indexOf('#')
  const slash = value.indexOf('/')
  if (
    colon === -1 ||
    (slash !== -1 && colon > slash) ||
    (questionMark !== -1 && colon > questionMark) ||
    (numberSign !== -1 && colon > numberSign) ||
    SAFE_PROTOCOL.test(value.slice(0, colon))
  ) {
    return value
  }
  return ''
}

const EXTENSIONS = [gfm()]
const MDAST_EXTENSIONS = [gfmFromMarkdown()]

export function parseMarkdown(text: string, transforms: readonly MarkdownTransform[] = []): Root {
  const tree = fromMarkdown(text, { extensions: EXTENSIONS, mdastExtensions: MDAST_EXTENSIONS })
  for (const transform of transforms) transform(tree)
  return tree
}

const text = (value: string): HText => ({ type: 'text', value })

function element(tagName: string, properties: Properties, children: HNode[] = []): HElement {
  return { type: 'element', tagName, properties, children }
}

const isElement = (node: HNode | undefined, tagName: string): node is HElement =>
  node?.type === 'element' && node.tagName === tagName

function wrap(nodes: readonly HNode[], loose = false): HNode[] {
  const result: HNode[] = loose ? [text('\n')] : []
  nodes.forEach((node, index) => {
    if (index > 0) result.push(text('\n'))
    result.push(node)
  })
  if (loose && nodes.length > 0) result.push(text('\n'))
  return result
}

function applyData(from: Nodes, to: HNode): HNode {
  const data = from.data
  if (!data) return to
  let result = to
  if (typeof data.hName === 'string') {
    result =
      result.type === 'element'
        ? { ...result, tagName: data.hName }
        : element(data.hName, {}, [result])
  }
  if (result.type === 'element' && data.hProperties) {
    Object.assign(result.properties, data.hProperties)
  }
  return result
}

// Like trim-lines: drop spaces and tabs around line endings, not at the very start or end.
function trimLines(value: string): string {
  return value.replace(/[ \t]*(\r?\n|\r)[ \t]*/g, '$1')
}

function trimSpaceStart(value: string): string {
  return value.replace(/^[ \t]+/, '')
}

function listItemLoose(node: ListItem): boolean {
  return node.spread ?? node.children.length > 1
}

function listLoose(node: List): boolean {
  return node.spread === true || node.children.some(listItemLoose)
}

class HastBuilder {
  readonly definitions = new Map<string, Definition>()
  readonly footnotes = new Map<string, FootnoteDefinition>()
  readonly footnoteOrder: string[] = []
  readonly footnoteCounts = new Map<string, number>()

  constructor(tree: Root) {
    const visit = (node: Nodes): void => {
      if (node.type === 'definition' || node.type === 'footnoteDefinition') {
        const id = node.identifier.toUpperCase()
        if (node.type === 'definition') {
          if (!this.definitions.has(id)) this.definitions.set(id, node)
        } else if (!this.footnotes.has(id)) {
          this.footnotes.set(id, node)
        }
      }
      if ('children' in node) for (const child of node.children) visit(child)
    }
    visit(tree)
  }

  all(parent: Parents): HNode[] {
    const values: HNode[] = []
    parent.children.forEach((child, index) => {
      const result = this.one(child, parent)
      if (index > 0 && parent.children[index - 1]?.type === 'break') {
        const first = Array.isArray(result) ? undefined : result
        if (first?.type === 'text') first.value = trimSpaceStart(first.value)
        const head = first?.type === 'element' ? first.children[0] : undefined
        if (head?.type === 'text') head.value = trimSpaceStart(head.value)
      }
      if (Array.isArray(result)) values.push(...result)
      else if (result) values.push(result)
    })
    return values
  }

  one(node: Nodes, parent: Parents | undefined): HNode | HNode[] | undefined {
    switch (node.type) {
      case 'root':
        return element('root', {}, wrap(this.all(node)))
      case 'paragraph':
        return applyData(node, element('p', {}, this.all(node)))
      case 'heading':
        return applyData(node, element(`h${node.depth}`, {}, this.all(node)))
      case 'blockquote':
        return applyData(node, element('blockquote', {}, wrap(this.all(node), true)))
      case 'emphasis':
        return applyData(node, element('em', {}, this.all(node)))
      case 'strong':
        return applyData(node, element('strong', {}, this.all(node)))
      case 'delete':
        return applyData(node, element('del', {}, this.all(node)))
      case 'thematicBreak':
        return applyData(node, element('hr', {}))
      case 'break':
        return [applyData(node, element('br', {})), text('\n')]
      case 'text':
        return applyData(node, text(trimLines(node.value)))
      case 'html':
        return applyData(node, text(node.value))
      case 'inlineCode':
        return applyData(node, element('code', {}, [text(node.value.replace(/\r?\n|\r/g, ' '))]))
      case 'code': {
        const language = node.lang ? node.lang.split(/\s+/) : []
        const properties: Properties = language[0] ? { className: [`language-${language[0]}`] } : {}
        const code = element('code', properties, [text(node.value ? `${node.value}\n` : '')])
        return element('pre', {}, [applyData(node, code)])
      }
      case 'link':
        return applyData(
          node,
          element('a', withTitle({ href: normalizeUri(node.url) }, node.title), this.all(node)),
        )
      case 'image':
        return applyData(
          node,
          element(
            'img',
            withTitle({ src: normalizeUri(node.url), alt: node.alt ?? undefined }, node.title),
          ),
        )
      case 'linkReference':
      case 'imageReference':
        return this.reference(node)
      case 'footnoteReference':
        return this.footnoteReference(node.identifier, node)
      case 'list':
        return this.list(node)
      case 'listItem':
        return this.listItem(node, parent)
      case 'table': {
        const rows = node.children.map((row) => this.tableRow(row, node.children, node.align))
        const [head, ...body] = rows
        const content: HNode[] = []
        if (head) content.push(element('thead', {}, wrap([head], true)))
        if (body.length > 0) content.push(element('tbody', {}, wrap(body, true)))
        return applyData(node, element('table', {}, wrap(content, true)))
      }
      case 'tableRow':
        return this.tableRow(node, undefined, undefined)
      case 'definition':
      case 'footnoteDefinition':
      case 'yaml':
        return undefined
      default: {
        const value: unknown = 'value' in node ? node.value : undefined
        if (typeof value === 'string' && node.data?.hProperties === undefined) {
          return applyData(node, text(value))
        }
        return applyData(node, element('div', {}, 'children' in node ? this.all(node) : []))
      }
    }
  }

  reference(node: LinkReference | ImageReference): HNode | HNode[] {
    const definition = this.definitions.get(node.identifier.toUpperCase())
    if (!definition) return this.revert(node)
    if (node.type === 'imageReference') {
      const properties = withTitle(
        { src: normalizeUri(definition.url), alt: node.alt ?? undefined },
        definition.title,
      )
      return applyData(node, element('img', properties))
    }
    const properties = withTitle({ href: normalizeUri(definition.url) }, definition.title)
    return applyData(node, element('a', properties, this.all(node)))
  }

  revert(node: LinkReference | ImageReference): HNode[] {
    let suffix = ']'
    if (node.referenceType === 'collapsed') suffix += '[]'
    else if (node.referenceType === 'full') suffix += `[${node.label ?? node.identifier}]`
    if (node.type === 'imageReference') return [text(`![${node.alt ?? ''}${suffix}`)]
    const contents = this.all(node)
    const head = contents[0]
    if (head?.type === 'text') head.value = `[${head.value}`
    else contents.unshift(text('['))
    const tail = contents[contents.length - 1]
    if (tail?.type === 'text') tail.value += suffix
    else contents.push(text(suffix))
    return contents
  }

  footnoteReference(identifier: string, node: Nodes): HNode {
    const id = identifier.toUpperCase()
    const safeId = normalizeUri(id.toLowerCase())
    const index = this.footnoteOrder.indexOf(id)
    let counter: number
    let reuse = this.footnoteCounts.get(id)
    if (reuse === undefined) {
      reuse = 0
      this.footnoteOrder.push(id)
      counter = this.footnoteOrder.length
    } else {
      counter = index + 1
    }
    reuse += 1
    this.footnoteCounts.set(id, reuse)
    const link = element(
      'a',
      {
        href: `#user-content-fn-${safeId}`,
        id: `user-content-fnref-${safeId}${reuse > 1 ? `-${reuse}` : ''}`,
        dataFootnoteRef: true,
        ariaDescribedBy: ['footnote-label'],
      },
      [text(String(counter))],
    )
    return applyData(node, element('sup', {}, [link]))
  }

  list(node: List): HNode {
    const results = this.all(node)
    const properties: Properties = {}
    if (typeof node.start === 'number' && node.start !== 1) properties.start = node.start
    const hasTask = results.some((child) => {
      const classes = child.type === 'element' ? child.properties.className : undefined
      return isElement(child, 'li') && Array.isArray(classes) && classes.includes('task-list-item')
    })
    if (hasTask) properties.className = ['contains-task-list']
    return applyData(node, element(node.ordered ? 'ol' : 'ul', properties, wrap(results, true)))
  }

  listItem(node: ListItem, parent: Parents | undefined): HNode {
    const results = this.all(node)
    const loose = parent?.type === 'list' ? listLoose(parent) : listItemLoose(node)
    const properties: Properties = {}
    if (typeof node.checked === 'boolean') {
      let paragraph = results[0]
      if (!isElement(paragraph, 'p')) {
        paragraph = element('p', {})
        results.unshift(paragraph)
      }
      if (paragraph.children.length > 0) paragraph.children.unshift(text(' '))
      paragraph.children.unshift(
        element('input', { type: 'checkbox', checked: node.checked, disabled: true }),
      )
      properties.className = ['task-list-item']
    }
    const children: HNode[] = []
    results.forEach((child, index) => {
      if (loose || index !== 0 || !isElement(child, 'p')) children.push(text('\n'))
      if (isElement(child, 'p') && !loose) children.push(...child.children)
      else children.push(child)
    })
    const tail = results[results.length - 1]
    if (tail && (loose || !isElement(tail, 'p'))) children.push(text('\n'))
    return applyData(node, element('li', properties, children))
  }

  tableRow(
    node: TableRow,
    siblings: readonly TableRow[] | undefined,
    align: readonly (string | null)[] | null | undefined,
  ): HNode {
    const tagName = siblings?.indexOf(node) === 0 ? 'th' : 'td'
    const length = align ? align.length : node.children.length
    const cells: HNode[] = []
    for (let index = 0; index < length; index++) {
      const cell = node.children[index]
      const alignValue = align?.[index]
      const result = element(tagName, alignValue ? { align: alignValue } : {})
      if (cell) {
        result.children = this.all(cell)
        cells.push(applyData(cell, result))
      } else {
        cells.push(result)
      }
    }
    return applyData(node, element('tr', {}, wrap(cells, true)))
  }

  footer(): HNode | undefined {
    // Notes can cite other notes, which joins them to the order while this loop runs.
    const contents: (HNode[] | undefined)[] = []
    for (let index = 0; index < this.footnoteOrder.length; index++) {
      const definition = this.footnotes.get(this.footnoteOrder[index] ?? '')
      contents[index] = definition ? this.all(definition) : undefined
    }
    const items: HNode[] = []
    this.footnoteOrder.forEach((id, referenceIndex) => {
      const definition = this.footnotes.get(id)
      const content = contents[referenceIndex]
      if (!definition || !content) return
      const safeId = normalizeUri(definition.identifier.toUpperCase().toLowerCase())
      const backReferences: HNode[] = []
      const counts = this.footnoteCounts.get(id) ?? 0
      for (let reuse = 1; reuse <= counts; reuse++) {
        if (backReferences.length > 0) backReferences.push(text(' '))
        const label: HNode[] = [text('↩')]
        if (reuse > 1) label.push(element('sup', {}, [text(String(reuse))]))
        backReferences.push(
          element(
            'a',
            {
              href: `#user-content-fnref-${safeId}${reuse > 1 ? `-${reuse}` : ''}`,
              dataFootnoteBackref: '',
              ariaLabel: `Back to reference ${referenceIndex + 1}${reuse > 1 ? `-${reuse}` : ''}`,
              className: ['data-footnote-backref'],
            },
            label,
          ),
        )
      }
      const tail = content[content.length - 1]
      if (isElement(tail, 'p')) {
        const tailTail = tail.children[tail.children.length - 1]
        if (tailTail?.type === 'text') tailTail.value += ' '
        else tail.children.push(text(' '))
        tail.children.push(...backReferences)
      } else {
        content.push(...backReferences)
      }
      items.push(element('li', { id: `user-content-fn-${safeId}` }, wrap(content, true)))
    })
    if (items.length === 0) return undefined
    return element('section', { dataFootnotes: true, className: ['footnotes'] }, [
      element('h2', { className: ['sr-only'], id: 'footnote-label' }, [text('Footnotes')]),
      text('\n'),
      element('ol', {}, wrap(items, true)),
      text('\n'),
    ])
  }
}

function withTitle(properties: Properties, title: string | null | undefined): Properties {
  if (title !== null && title !== undefined) properties.title = title
  return properties
}

const TABLE_PARTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr'])
const ALIGNED_CELLS = new Set(['td', 'th'])
const URL_PROPERTY: Record<string, string> = { a: 'href', img: 'src' }

function propName(name: string): string {
  if (/^data[A-Z]/.test(name)) return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
  if (/^aria[A-Z]/.test(name)) return `aria-${name.slice(4).toLowerCase()}`
  return name
}

const TEXT_ALIGN: Record<string, CSSProperties['textAlign']> = {
  left: 'left',
  right: 'right',
  center: 'center',
}

function reactProps(node: HElement, urlTransform: UrlTransform): MarkdownElementProps {
  const props: MarkdownElementProps = {}
  let align: CSSProperties['textAlign']
  for (const [name, raw] of Object.entries(node.properties)) {
    if (raw === undefined || (typeof raw === 'number' && Number.isNaN(raw))) continue
    let value = Array.isArray(raw) ? raw.join(' ') : raw
    if (URL_PROPERTY[node.tagName] === name) {
      value = urlTransform(String(value || ''))
      // React leaves out an empty src anyway, and warns when given one.
      if (name === 'src' && value === '') continue
    }
    if (name === 'align' && typeof value === 'string' && ALIGNED_CELLS.has(node.tagName)) {
      align = TEXT_ALIGN[value]
    } else {
      props[propName(name)] = value
    }
  }
  if (align) props.style = { textAlign: align }
  return props
}

function renderChildren(
  nodes: readonly HNode[],
  components: MarkdownComponents,
  urlTransform: UrlTransform,
): ReactNode[] {
  const counts = new Map<string, number>()
  return nodes.map((node) => {
    if (node.type === 'text') return node.value
    const count = counts.get(node.tagName) ?? 0
    counts.set(node.tagName, count + 1)
    return renderElement(node, `${node.tagName}-${count}`, components, urlTransform)
  })
}

function renderElement(
  node: HElement,
  key: string,
  components: MarkdownComponents,
  urlTransform: UrlTransform,
): ReactNode {
  const children = TABLE_PARTS.has(node.tagName)
    ? node.children.filter((child) => child.type !== 'text' || /[^ \t\n\f\r]/.test(child.value))
    : node.children
  const rendered = renderChildren(children, components, urlTransform)
  const props = reactProps(node, urlTransform)
  if (rendered.length > 0) props.children = rendered.length === 1 ? rendered[0] : rendered
  return createElement(components[node.tagName] ?? node.tagName, { ...props, key })
}

export function renderMarkdown(
  tree: Root,
  components: MarkdownComponents = {},
  urlTransform: UrlTransform = defaultUrlTransform,
): ReactNode {
  const builder = new HastBuilder(tree)
  const root = builder.one(tree, undefined)
  const nodes = root && !Array.isArray(root) && root.type === 'element' ? root.children : []
  const foot = builder.footer()
  if (foot) nodes.push(text('\n'), foot)
  return createElement(Fragment, null, renderChildren(nodes, components, urlTransform))
}
