import { Fragment, type ReactNode } from 'react'

type HtmlNode = string | { className: string; children: HtmlNode[] }

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, '&')
}

const TAG_RE = /<span\s+class="([^"]+)">|<\/span>/g

/** Parses highlight.js HTML (`<span class="...">` + escaped text) into a safe tree. */
export function parseHighlightedHtml(html: string): HtmlNode[] {
  const root: HtmlNode[] = []
  const stack: HtmlNode[][] = [root]
  let lastIndex = 0

  TAG_RE.lastIndex = 0
  for (const match of html.matchAll(TAG_RE)) {
    const idx = match.index ?? 0
    const current = stack[stack.length - 1]
    if (idx > lastIndex && current) {
      current.push(decodeEntities(html.slice(lastIndex, idx)))
    }
    const className = match[1]
    if (className !== undefined) {
      const children: HtmlNode[] = []
      current?.push({ className, children })
      stack.push(children)
    } else if (stack.length > 1) {
      stack.pop()
    }
    lastIndex = idx + match[0].length
  }

  if (lastIndex < html.length) {
    stack[stack.length - 1]?.push(decodeEntities(html.slice(lastIndex)))
  }

  return root
}

function renderNodes(nodes: readonly HtmlNode[], prefix: string): ReactNode {
  return nodes.map((node, idx) => {
    const key = `${prefix}-${idx}`
    if (typeof node === 'string') {
      return <Fragment key={key}>{node}</Fragment>
    }
    return (
      <span key={key} className={node.className}>
        {renderNodes(node.children, key)}
      </span>
    )
  })
}

export function HighlightedHtml({ html }: { html: string }) {
  if (!html) return <> </>
  return <>{renderNodes(parseHighlightedHtml(html), 'h')}</>
}
