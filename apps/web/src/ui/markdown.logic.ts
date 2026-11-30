/** Remark helpers the Markdown component uses for any file (the Reader's book sections too). */

type MdNode = {
  type: string
  children?: MdNode[]
  position?: { start?: { line?: number } }
  data?: { hProperties?: Record<string, string | number | boolean | string[]> }
}

function isMdNode(value: unknown): value is MdNode {
  return typeof value === 'object' && value !== null && 'type' in value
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

/**
 * Marks blocks with the source line they start on (`data-line`), so the Reader can scroll to
 * the lines a ref cites.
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
