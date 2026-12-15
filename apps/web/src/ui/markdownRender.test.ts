import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  defaultUrlTransform,
  type MarkdownComponents,
  parseMarkdown,
  renderMarkdown,
} from './markdownRender.ts'

function render(markdown: string, components?: MarkdownComponents): string {
  return renderToStaticMarkup(
    createElement(Fragment, null, renderMarkdown(parseMarkdown(markdown), components)),
  )
}

describe('renderMarkdown', () => {
  it('renders GitHub-flavored markdown', () => {
    const html = render(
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

  it('shows raw HTML as text and drops unsafe link protocols', () => {
    const html = render('<b>x</b> [go](javascript:alert(1)) [ok](mailto:a@b.c)')
    expect(html).toBe('<p>&lt;b&gt;x&lt;/b&gt; <a href="">go</a> <a href="mailto:a@b.c">ok</a></p>')
  })

  it('applies transforms, hName and hProperties, and hands elements to components', () => {
    const tree = parseMarkdown('Hello *you*', [
      (root) => {
        const paragraph = root.children[0]
        if (paragraph)
          paragraph.data = { hName: 'section', hProperties: { dataLine: 1, className: ['a', 'b'] } }
      },
    ])
    const html = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        renderMarkdown(tree, {
          em: ({ children }) => createElement('mark', null, children),
        }),
      ),
    )
    expect(html).toBe('<section data-line="1" class="a b">Hello <mark>you</mark></section>')
  })
})

describe('defaultUrlTransform', () => {
  it('keeps relative and safe URLs and blanks other protocols', () => {
    expect(defaultUrlTransform('./a.md')).toBe('./a.md')
    expect(defaultUrlTransform('#x:y')).toBe('#x:y')
    expect(defaultUrlTransform('HTTPS://a.example')).toBe('HTTPS://a.example')
    expect(defaultUrlTransform('xmpp:me@a.example')).toBe('xmpp:me@a.example')
    expect(defaultUrlTransform('data:text/html,x')).toBe('')
    expect(defaultUrlTransform('vbscript:x')).toBe('')
  })
})
