import { describe, expect, it } from 'vitest'
import {
  highlightCodeLines,
  languageFromPath,
  languageLabel,
  splitHighlightedHtmlLines,
} from './highlight.ts'

describe('highlight utilities', () => {
  it('detects languages from file paths and filenames', () => {
    expect(languageFromPath('exercises/chapter05/last.c')).toBe('c')
    expect(languageFromPath('include/utmp.h')).toBe('c')
    expect(languageFromPath('Makefile')).toBe('makefile')
    expect(languageFromPath('notes/chapter06.md')).toBe('markdown')
    expect(languageFromPath('docs/pipes.mdx')).toBe('markdown')
    expect(languageFromPath('scripts/test.sh')).toBe('bash')
    expect(languageFromPath('README')).toBeNull()
  })

  it('produces short display labels for language badges', () => {
    expect(languageLabel('c')).toBe('C')
    expect(languageLabel('sh')).toBe('Shell')
    expect(languageLabel('markdown')).toBe('Markdown')
    expect(languageLabel('makefile')).toBe('Makefile')
    expect(languageLabel('zig-ish')).toBe('zig-ish')
    expect(languageLabel(null)).toBeNull()
  })

  it('balances span tags across multiline tokens', () => {
    const html = '<span class="hljs-comment">/* line 1\n * line 2\n */</span>\nint x;'
    const lines = splitHighlightedHtmlLines(html)
    expect(lines).toEqual([
      '<span class="hljs-comment">/* line 1</span>',
      '<span class="hljs-comment"> * line 2</span>',
      '<span class="hljs-comment"> */</span>',
      'int x;',
    ])
  })

  it('highlights C code into per-line HTML matching line count', () => {
    const src = '/* multi\nline */\nint main(void) {\n  return 0;\n}\n'
    const lines = highlightCodeLines(src, 'c')
    expect(lines).toHaveLength(5)
    expect(lines[0]).toContain('hljs-comment')
    expect(lines[1]).toContain('hljs-comment')
    expect(lines[2]).toContain('hljs-type')
    expect(lines[3]).toContain('hljs-keyword')
  })

  it('escapes HTML safely when language is unknown', () => {
    const lines = highlightCodeLines('<script>alert(1)</script>\n', null)
    expect(lines).toEqual(['&lt;script&gt;alert(1)&lt;/script&gt;'])
  })
})
