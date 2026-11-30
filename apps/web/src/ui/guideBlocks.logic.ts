/**
 * The blocks a guide's Markdown can use (ADR-0008), as a remark plugin over `remark-directive`'s
 * syntax tree. Each block becomes plain HTML with a class (check, callout, key ideas, explorer
 * card) or a `data-block` element the Markdown component renders (predict and its options).
 *
 *   ::::check            :::callout[Title]{kind=misconception}     ::interactive[Name]{href="…"}
 *                                                                  ::explorer[Title]{name=… key=value}
 *   Question?            Text.
 *   :::answer            :::                                      :::key-ideas
 *   Answer.                                                       - …
 *   :::                  ::::predict                              :::
 *   ::::                 Question?
 *                        :::option[Label]{correct}
 *                        Feedback.
 *                        :::
 *                        ::::
 *
 * Inline directives (`:name`) are never blocks: `remark-directive` would read `sysprog:src/io.c`
 * or `10:30` as one, so they are turned back into their text.
 */

export type MdNode = {
  type: string
  name?: string
  value?: string
  url?: string
  attributes?: Record<string, string | null | undefined> | null
  children?: MdNode[]
  position?: { start?: { line?: number } }
  data?: {
    hName?: string
    hProperties?: Record<string, string | number | boolean | string[]>
    directiveLabel?: boolean
  }
}

function isMdNode(value: unknown): value is MdNode {
  return typeof value === 'object' && value !== null && 'type' in value
}

const text = (value: string): MdNode => ({ type: 'text', value })

/** A node rendered as `tag` with a class, holding `children`. */
function element(tag: string, className: string, children: MdNode[]): MdNode {
  return {
    type: 'paragraph',
    data: { hName: tag, hProperties: { className: [className] } },
    children,
  }
}

function setElement(
  node: MdNode,
  tag: string,
  properties: Record<string, string | number | boolean | string[]>,
): void {
  // Keep the source line a block starts on (remarkLineAnchors); replace everything else.
  const line = node.data?.hProperties?.dataLine
  node.data = {
    ...node.data,
    hName: tag,
    hProperties: line === undefined ? properties : { dataLine: line, ...properties },
  }
}

/** The text an inline directive was written as, minus attributes it can't have had. */
function directiveText(node: MdNode): MdNode[] {
  const label = node.children ?? []
  if (label.length === 0) return [text(`:${node.name ?? ''}`)]
  return [text(`:${node.name ?? ''}[`), ...label, text(']')]
}

function lineOf(node: MdNode): { dataLine?: number } {
  const line = node.data?.hProperties?.dataLine
  return typeof line === 'number' ? { dataLine: line } : {}
}

function splitLabel(node: MdNode): { label: MdNode[]; rest: MdNode[] } {
  const children = node.children ?? []
  const first = children[0]
  if (first?.data?.directiveLabel) return { label: first.children ?? [], rest: children.slice(1) }
  return { label: [], rest: children }
}

const CALLOUT_KINDS = new Set(['misconception', 'beyond', 'note', 'tip', 'warn'])

function transformBlock(node: MdNode, index: number): MdNode[] {
  const attrs = node.attributes ?? {}
  if (node.type === 'textDirective') return directiveText(node)

  if (node.type === 'leafDirective') {
    if (node.name === 'explorer') {
      const { name, ...params } = attrs
      const values: Record<string, string> = {}
      for (const [key, value] of Object.entries(params)) {
        if (typeof value === 'string') values[key] = value
      }
      return [
        {
          type: 'paragraph',
          data: {
            hName: 'div',
            hProperties: {
              dataBlock: 'explorer',
              dataName: name ?? '',
              dataParams: JSON.stringify(values),
              ...lineOf(node),
            },
          },
          children: node.children ?? [],
        },
      ]
    }
    const href = attrs.href
    if (node.name === 'interactive' && href && /^https?:\/\//.test(href)) {
      let host = href
      try {
        host = new URL(href).host
      } catch {
        // Keep the raw href as the host line.
      }
      const card: MdNode = {
        type: 'paragraph',
        data: {
          hName: 'a',
          hProperties: {
            href,
            target: '_blank',
            rel: 'noreferrer',
            className: ['guide-interactive'],
            ...lineOf(node),
          },
        },
        children: [
          element('span', 'guide-interactive-kicker', [text('Interactive explorer')]),
          element('span', 'guide-interactive-title', node.children ?? []),
          element('span', 'guide-interactive-host', [text(`Opens on ${host}`)]),
        ],
      }
      return [card]
    }
    return [
      { type: 'paragraph', children: [text(`::${node.name ?? ''}`), ...(node.children ?? [])] },
    ]
  }

  if (node.type !== 'containerDirective') return [node]
  const { label, rest } = splitLabel(node)
  switch (node.name) {
    case 'check':
      setElement(node, 'section', { className: ['guide-check'] })
      node.children = rest
      return [node]
    case 'answer':
      setElement(node, 'details', { className: ['guide-answer'] })
      node.children = [element('summary', 'guide-answer-summary', [text('Show answer')]), ...rest]
      return [node]
    case 'predict': {
      setElement(node, 'div', { dataBlock: 'predict', className: ['guide-predict'] })
      let option = 0
      for (const child of rest) {
        if (child.type === 'containerDirective' && child.name === 'option') {
          child.data = { ...child.data, hProperties: { dataIndex: option } }
          option += 1
        }
      }
      node.children = rest
      return [node]
    }
    case 'option': {
      const optionIndex = node.data?.hProperties?.dataIndex ?? index
      setElement(node, 'div', {
        dataBlock: 'option',
        dataIndex: typeof optionIndex === 'number' ? optionIndex : index,
        dataCorrect: attrs.correct !== undefined && attrs.correct !== 'false',
      })
      node.children = [element('span', 'guide-option-label', label), ...rest]
      return [node]
    }
    case 'callout': {
      const kind = attrs.kind && CALLOUT_KINDS.has(attrs.kind) ? attrs.kind : 'note'
      setElement(node, 'aside', { className: ['guide-callout'], dataKind: kind })
      node.children =
        label.length > 0 ? [element('p', 'guide-callout-title', label), ...rest] : rest
      return [node]
    }
    case 'key-ideas':
      setElement(node, 'aside', { className: ['guide-key-ideas'] })
      node.children = [element('p', 'guide-key-ideas-title', [text('Key ideas')]), ...rest]
      return [node]
    default:
      setElement(node, 'div', { className: ['guide-block'] })
      node.children = rest
      return [node]
  }
}

/** An `explorer` block's parameters, as the plugin wrote them; anything else reads as none. */
export function explorerBlockParams(json: unknown): Record<string, string> {
  if (typeof json !== 'string') return {}
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return {}
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const params: Record<string, string> = {}
  for (const [key, v] of Object.entries(value)) {
    if (typeof v === 'string') params[key] = v
  }
  return params
}

/** Joins neighbouring text nodes, so a ref split by a reverted directive reads as one again. */
function mergeText(children: MdNode[]): MdNode[] {
  const out: MdNode[] = []
  for (const child of children) {
    const last = out[out.length - 1]
    if (child.type === 'text' && last?.type === 'text') {
      last.value = `${last.value ?? ''}${child.value ?? ''}`
    } else {
      out.push(child)
    }
  }
  return out
}

function walk(node: MdNode): void {
  if (!node.children) return
  const next: MdNode[] = []
  node.children.forEach((child, i) => {
    // Children first: an option's index is set by its predict before the option is visited.
    const replaced = transformBlock(child, i)
    for (const r of replaced) walk(r)
    next.push(...replaced)
  })
  node.children = mergeText(next)
}

/** The remark plugin: run after `remark-directive`. */
export function remarkGuideBlocks() {
  return (tree: unknown): void => {
    if (isMdNode(tree)) walk(tree)
  }
}

/** Block types worth landing on when a ref cites a line range of the file. */
const ANCHORED = new Set([
  'paragraph',
  'heading',
  'code',
  'list',
  'listItem',
  'table',
  'blockquote',
  'thematicBreak',
  'containerDirective',
  'leafDirective',
])

function anchorLines(node: MdNode): void {
  for (const child of node.children ?? []) {
    const line = child.position?.start?.line
    if (line !== undefined && ANCHORED.has(child.type)) {
      child.data = {
        ...child.data,
        hProperties: { ...child.data?.hProperties, dataLine: line },
      }
    }
    if (child.type === 'list' || child.type === 'containerDirective') anchorLines(child)
  }
}

/**
 * Marks blocks with the source line they start on (`data-line`), so the Reader can scroll to
 * the lines a ref cites. Run before `remarkGuideBlocks`, which keeps these properties.
 */
export function remarkLineAnchors() {
  return (tree: unknown): void => {
    if (isMdNode(tree)) anchorLines(tree)
  }
}

/** A heading's anchor, as GitHub and Astro write it: `Where did my terabyte go?` -> `where-did-my-terabyte-go`. */
export function headingSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}
