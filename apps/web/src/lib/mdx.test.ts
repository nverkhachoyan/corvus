import { describe, expect, it } from 'vitest'
import { mdxToMarkdown } from './mdx.ts'

describe('mdxToMarkdown', () => {
  it('drops import and export blocks', () => {
    const mdx = [
      "import { Callout } from '../components'",
      'export const meta = {',
      "  title: 'Pipes',",
      '}',
      '',
      '# Pipes',
    ].join('\n')
    expect(mdxToMarkdown(mdx).trim()).toBe('# Pipes')
  })

  it('keeps the text inside components and drops the tags', () => {
    const mdx = '<Callout type="warn" onClose={() => x > 1}>\nMind the **buffer**.\n</Callout>'
    expect(mdxToMarkdown(mdx).trim()).toBe('Mind the **buffer**.')
  })

  it('drops self-closing components, fragments, expressions and comments', () => {
    expect(mdxToMarkdown('A <Chart data={[1, 2]} /> b <>c</> {props.d} {/* e */}<!-- f -->g')).toBe(
      'A  b c  g',
    )
  })

  it('leaves code, autolinks, escapes and comparisons alone', () => {
    const mdx = [
      'Use `<Tag>` and `{x}`, see <https://example.com>, \\{literal\\}, a < b.',
      '```tsx',
      'import x from "y"',
      '<Tag prop={1} />',
      '```',
    ].join('\n')
    expect(mdxToMarkdown(mdx)).toBe(mdx)
  })
})
