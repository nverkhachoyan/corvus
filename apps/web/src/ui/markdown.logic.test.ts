import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { describe, expect, it } from 'vitest'
import { headingSlug, remarkGfmParse, remarkLineAnchors } from './markdown.logic.ts'

function renderGfm(markdown: string): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfmParse] }, markdown),
  )
}

describe('remarkGfmParse', () => {
  it('renders GitHub-flavored markdown', () => {
    const html = renderGfm(
      [
        '| Term | Meaning |',
        '| :--- | ---: |',
        '| ~~old~~ | new |',
        '',
        '- [x] read chapter 2',
        '- [ ] quiz',
        '',
        'See https://example.com/notes and a note.[^1]',
        '',
        '[^1]: The footnote.',
      ].join('\n'),
    )
    expect(html).toContain('<table>')
    expect(html).toContain('<th style="text-align:left">Term</th>')
    expect(html).toContain('<del>old</del>')
    expect(html).toContain('<input type="checkbox" disabled="" checked=""/>')
    expect(html).toContain('<a href="https://example.com/notes">https://example.com/notes</a>')
    expect(html).toContain('data-footnotes')
    expect(html).toContain('The footnote.')
  })

  it('registers the parser extensions and no markdown writer', () => {
    const data: { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] } = {}
    remarkGfmParse.call({ data: () => data })
    expect(data.micromarkExtensions).toHaveLength(1)
    expect(data.fromMarkdownExtensions).toHaveLength(1)
    expect(data).not.toHaveProperty('toMarkdownExtensions')
  })
})

describe('remarkLineAnchors', () => {
  it('marks blocks and list items with their first source line', () => {
    const tree = {
      type: 'root',
      children: [
        { type: 'paragraph', position: { start: { line: 3 } }, children: [] },
        {
          type: 'list',
          position: { start: { line: 5 } },
          children: [{ type: 'listItem', position: { start: { line: 6 } }, children: [] }],
        },
        { type: 'html', position: { start: { line: 8 } } },
      ],
    }
    remarkLineAnchors()(tree)
    const [p, list, html] = tree.children
    expect(p).toMatchObject({ data: { hProperties: { dataLine: 3 } } })
    expect(list).toMatchObject({ data: { hProperties: { dataLine: 5 } } })
    expect(list?.children?.[0]).toMatchObject({ data: { hProperties: { dataLine: 6 } } })
    expect(html).not.toHaveProperty('data')
  })
})

describe('headingSlug', () => {
  it('matches the anchors GitHub and Astro write', () => {
    expect(headingSlug('Where did my terabyte go?')).toBe('where-did-my-terabyte-go')
    expect(headingSlug('The `stat` structure')).toBe('the-stat-structure')
    expect(headingSlug('ext2/3/4 layout')).toBe('ext234-layout')
  })
})
