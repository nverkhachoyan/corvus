import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'

type MdNode = {
  type: string
  children?: MdNode[]
  position?: { start?: { line?: number } }
  data?: { hProperties?: Record<string, string | number | boolean | string[]> }
}

function isMdNode(value: unknown): value is MdNode {
  return typeof value === 'object' && value !== null && 'type' in value
}

const ANCHORED = new Set([
  'paragraph',
  'heading',
  'code',
  'list',
  'listItem',
  'table',
  'blockquote',
  'thematicBreak',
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
    if (child.type === 'list') anchorLines(child)
  }
}

export function remarkLineAnchors() {
  return (tree: unknown): void => {
    if (isMdNode(tree)) anchorLines(tree)
  }
}

export function headingSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

type ParserData = { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] }

// remark-gfm also registers the markdown writer (mdast-util-to-markdown, markdown-table),
// which the browser never runs; this registers GFM for parsing only.
export function remarkGfmParse(this: { data(): object }): void {
  const data: ParserData = this.data()
  data.micromarkExtensions ??= []
  data.micromarkExtensions.push(gfm())
  data.fromMarkdownExtensions ??= []
  data.fromMarkdownExtensions.push(gfmFromMarkdown())
}
