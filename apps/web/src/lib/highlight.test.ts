import eager from 'highlight.js'
import { describe, expect, it, vi } from 'vitest'
import {
  highlightCode,
  highlightCodeLines,
  highlighterReady,
  languageFromPath,
  languageLabel,
  loadHighlighter,
  resolveLanguage,
  splitHighlightedHtmlLines,
} from './highlight.ts'

const SAMPLES: Record<string, string> = {
  // Grammars with embedded languages come first, before those languages load on their own.
  markdown: '# Title\n\nSome *text* with <kbd>Ctrl</kbd> and `code`.\n\n- item',
  xml: '<style>p { color: red }</style>\n<script>const a = 1 < 2</script>\n<p id="x">hi</p>',
  bash: 'for f in *.c; do\n  gcc -O2 "$f" -o "$f.out" # build\ndone',
  c: '#include <stdio.h>\nint main(void) { printf("%d\\n", 1); return 0; }',
  cpp: 'template <typename T> struct Box { std::vector<T> items; };',
  css: '.card > a:hover { color: #0af; margin: 0 auto !important; }',
  diff: '--- a/x.c\n+++ b/x.c\n@@ -1 +1 @@\n-int a;\n+long a;',
  go: 'package main\nfunc main() { ch := make(chan int); go func() { ch <- 1 }() }',
  javascript: 'const el = html`<b class="x">hi</b>`\nconst s = css`a { color: red; }`',
  json: '{ "a": [1, 2.5, true, null], "b": { "c": "d" } }',
  makefile: 'all: main.o\n\t$(CC) -o app $^ # link',
  python: 'def area(r: float) -> float:\n    """Circle."""\n    return 3.14 * r ** 2',
  rust: 'fn main() { let v: Vec<u8> = vec![1, 2]; println!("{:?}", v); }',
  sql: 'SELECT id, name FROM users WHERE age > 30 ORDER BY name LIMIT 5;',
  typescript: 'type P = { x: number }\nconst t = html`<p>{p.x}</p>`',
  x86asm: 'mov eax, 1\nint 0x80 ; exit',
  yaml: 'name: corvus\nversion: 1.0\nlist:\n  - a\n  - b',
}

// Loaded grammars stay in the module, so a test that needs none loaded yet takes a fresh copy
// rather than relying on running before the others.
async function freshHighlighter(): Promise<typeof import('./highlight.ts')> {
  vi.resetModules()
  return import('./highlight.ts')
}

describe('on-demand highlighting', () => {
  it('returns escaped text until the grammar is loaded, then highlights', async () => {
    const { highlightCode, highlighterReady, loadHighlighter } = await freshHighlighter()
    const code = 'fn x() -> u8 { 1 }'
    expect(highlighterReady('rs')).toBe(false)
    expect(highlightCode(code, 'rs')).toBe('fn x() -&gt; u8 { 1 }')
    await loadHighlighter('rs')
    expect(highlighterReady('rs')).toBe(true)
    expect(highlightCode(code, 'rs')).toContain('hljs-keyword')
  })

  it('treats plain text and unknown languages as ready without loading anything', async () => {
    expect(highlighterReady(null)).toBe(true)
    expect(highlighterReady('txt')).toBe(true)
    expect(highlighterReady('zig-ish')).toBe(true)
    await loadHighlighter('zig-ish')
    expect(highlightCode('a < b', 'zig-ish')).toBe('a &lt; b')
  })

  it('matches the eager highlighter for every grammar, embedded languages included', async () => {
    const { highlightCode, loadHighlighter } = await freshHighlighter()
    for (const [language, code] of Object.entries(SAMPLES)) {
      await loadHighlighter(language)
      const expected = eager.highlight(code, { language, ignoreIllegals: true }).value
      expect(highlightCode(code, language), language).toBe(expected)
    }
  })

  it('resolves every alias the eager highlighter knew to the same grammar', () => {
    for (const language of Object.keys(SAMPLES)) {
      for (const alias of eager.getLanguage(language)?.aliases ?? []) {
        expect(resolveLanguage(alias), alias).toBe(language)
      }
    }
  })
})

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

  it('highlights C code into per-line HTML matching line count', async () => {
    await loadHighlighter('c')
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
