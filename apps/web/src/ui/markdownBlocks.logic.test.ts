import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { describe, expect, it } from 'vitest'
import { remarkGfmParse } from './markdown.logic.ts'
import { markdownBlocks } from './markdownBlocks.logic.ts'

function render(markdown: string): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfmParse] }, markdown),
  )
}

// Newlines between top-level elements are whitespace text nodes; the split render drops them.
function normalize(html: string): string {
  return html.replace(/>\n</g, '><')
}

const ANSWER = [
  '## Oxidative phosphorylation',
  '',
  'The **electron transport chain** pumps protons, and `ATP synthase` uses the gradient.',
  'A second line of the same paragraph.',
  '',
  '- complex I',
  '- complex III',
  '',
  '- complex IV, loose',
  '',
  '  with a continued paragraph',
  '',
  '    and indented code in the item',
  '',
  '1. first',
  '',
  '2) other marker',
  '',
  'Setext heading',
  '---',
  '',
  '***',
  '',
  '```ts',
  'const a = 1',
  '',
  'paragraph-looking line inside the fence',
  '',
  '```',
  '',
  '~~~~',
  '```',
  '',
  'still code',
  '~~~~',
  '',
  '> a quote',
  '> continued',
  '',
  '> another quote',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '    indented code',
  '',
  '    more indented code',
  '',
  '* [x] task',
  '',
  'Last paragraph with a [link](https://example.com) and ~~strike~~.',
  '',
].join('\n')

describe('markdownBlocks', () => {
  it('splits at blank lines that end every open block', () => {
    expect(markdownBlocks('# Title\n\nOne.\n\nTwo.')).toEqual(['# Title\n', 'One.\n', 'Two.'])
  })

  it('keeps list items, indented lines and fenced code with the block above', () => {
    expect(markdownBlocks('- a\n\n- b\n\n  more')).toHaveLength(1)
    expect(markdownBlocks('1. a\n\n2. b')).toHaveLength(1)
    expect(markdownBlocks('```\nx\n\ny\n```\n\nafter')).toEqual(['```\nx\n\ny\n```\n', 'after'])
    expect(markdownBlocks('```\nx\n\ny')).toHaveLength(1)
  })

  it('parses text with definitions or multi-paragraph HTML in one piece', () => {
    expect(markdownBlocks('See [x].\n\n[x]: https://example.com')).toHaveLength(1)
    expect(markdownBlocks('Note.[^1]\n\n[^1]: Footnote.')).toHaveLength(1)
    expect(markdownBlocks('<!--\n\nhidden\n\n-->\n\nshown')).toHaveLength(1)
    expect(markdownBlocks('<pre>\n\nx\n\n</pre>')).toHaveLength(1)
  })

  it('gives the text back when the blocks are joined', () => {
    expect(markdownBlocks(ANSWER).join('\n')).toBe(ANSWER)
    expect(markdownBlocks(ANSWER).length).toBeGreaterThanOrEqual(10)
  })

  // A few thousand whole parses: about 2 s alone, three times that on a busy machine.
  it('renders the same as one parse at every point while an answer streams in', {
    timeout: 30_000,
  }, () => {
    // Finished blocks repeat from one prefix to the next, as they do while a real answer streams.
    const rendered = new Map<string, string>()
    const renderBlock = (block: string): string => {
      let html = rendered.get(block)
      if (html === undefined) {
        html = render(block)
        rendered.set(block, html)
      }
      return html
    }
    for (let end = 1; end <= ANSWER.length; end++) {
      const text = ANSWER.slice(0, end)
      const split = markdownBlocks(text).map(renderBlock).join('')
      expect(normalize(split), JSON.stringify(text.slice(-40))).toBe(normalize(render(text)))
    }
  })
})
