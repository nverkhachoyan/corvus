import { describe, expect, it } from 'vitest'
import { chunkFile } from './chunk.ts'

describe('chunkFile', () => {
  describe('markdown', () => {
    it('handles heading paths across levels including popping', () => {
      const md = [
        '# Chapter 6',
        'Intro to chapter 6.',
        '## Notes: indirect blocks',
        'Details about indirect blocks.',
        '### Deep dive',
        'In-depth discussion.',
        '## Summary',
        'Summary of chapter 6.',
      ].join('\n')

      const chunks = chunkFile('doc.md', md)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 2,
          heading: 'Chapter 6',
          text: '# Chapter 6\nIntro to chapter 6.',
        },
        {
          startLine: 3,
          endLine: 4,
          heading: 'Chapter 6 > Notes: indirect blocks',
          text: '## Notes: indirect blocks\nDetails about indirect blocks.',
        },
        {
          startLine: 5,
          endLine: 6,
          heading: 'Chapter 6 > Notes: indirect blocks > Deep dive',
          text: '### Deep dive\nIn-depth discussion.',
        },
        {
          startLine: 7,
          endLine: 8,
          heading: 'Chapter 6 > Summary',
          text: '## Summary\nSummary of chapter 6.',
        },
      ])
    })

    it('treats a # line inside a fenced block as not a heading', () => {
      const md = [
        '# Title',
        '```markdown',
        '# Not a heading',
        '## Also not a heading',
        '```',
        '~~~sh',
        '# Comment inside tilde fence',
        '~~~',
        '## Real Section',
        'Some content.',
      ].join('\n')

      const chunks = chunkFile('notes.mdx', md)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 8,
          heading: 'Title',
          text: [
            '# Title',
            '```markdown',
            '# Not a heading',
            '## Also not a heading',
            '```',
            '~~~sh',
            '# Comment inside tilde fence',
            '~~~',
          ].join('\n'),
        },
        {
          startLine: 9,
          endLine: 10,
          heading: 'Title > Real Section',
          text: '## Real Section\nSome content.',
        },
      ])
    })

    it('creates a preamble chunk when content exists before the first heading', () => {
      const md = [
        'This is preamble content.',
        'Second preamble line.',
        '',
        '# First Heading',
        'Heading content.',
      ].join('\n')

      const chunks = chunkFile('article.markdown', md)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 3,
          heading: null,
          text: 'This is preamble content.\nSecond preamble line.\n',
        },
        {
          startLine: 4,
          endLine: 5,
          heading: 'First Heading',
          text: '# First Heading\nHeading content.',
        },
      ])
    })

    it('skips a blank preamble before the first heading', () => {
      const md = ['', '   ', '', '# Heading One', 'Content.'].join('\n')

      const chunks = chunkFile('article.md', md)
      expect(chunks).toEqual([
        {
          startLine: 4,
          endLine: 5,
          heading: 'Heading One',
          text: '# Heading One\nContent.',
        },
      ])
    })

    it('windows a long section while preserving the heading', () => {
      const lines = ['# Long Section']
      for (let i = 1; i <= 100; i++) {
        lines.push(`Line ${i}`)
      }
      const md = lines.join('\n')

      const chunks = chunkFile('long.md', md, { maxLines: 50 })
      // Total lines = 101. maxLines = 50, step = 40.
      // Window 0: 1..50
      // Window 1: 41..90
      // Window 2: 81..101
      expect(chunks).toHaveLength(3)
      expect(chunks[0]).toEqual({
        startLine: 1,
        endLine: 50,
        heading: 'Long Section',
        text: lines.slice(0, 50).join('\n'),
      })
      expect(chunks[1]).toEqual({
        startLine: 41,
        endLine: 90,
        heading: 'Long Section',
        text: lines.slice(40, 90).join('\n'),
      })
      expect(chunks[2]).toEqual({
        startLine: 81,
        endLine: 101,
        heading: 'Long Section',
        text: lines.slice(80, 101).join('\n'),
      })
    })

    it('skips whitespace-only sections', () => {
      const md = ['   ', '\t', ''].join('\n')
      const chunks = chunkFile('empty.md', md)
      expect(chunks).toEqual([])
    })
  })

  describe('contents lists', () => {
    it('leaves a Contents link list out and keeps the prose after it', () => {
      const text = [
        '<!-- b:111111 -->',
        '# Chapter 13: Pipes',
        '',
        "> Extracted from `book.pdf` by Corvus's PDF extractor 0.1.0. Printed pages 599–640.",
        '',
        '<!-- b:222222 -->',
        '## Contents',
        '',
        '<!-- b:333333 -->',
        '- [Pipes and FIFOs](#pipes) — p. 600',
        '- [FIFO files](#fifo) — p. 610',
        '',
        '<!-- source: ch13.pdf | book-page: 599 -->',
        '<!-- b:444444 -->',
        'A pipe connects two processes.',
        '',
        '## Next',
        'More.',
      ].join('\n')
      const chunks = chunkFile('ch13/00-front.md', text)
      expect(chunks.map((c) => c.heading)).toEqual([
        'Chapter 13: Pipes',
        'Chapter 13: Pipes > Next',
      ])
      expect(chunks.some((c) => c.text.includes('[Pipes and FIFOs]'))).toBe(false)
      const prose = chunks.find((c) => c.text.includes('A pipe connects'))
      expect(prose?.startLine).toBe(15)
    })
  })

  describe('code', () => {
    it('produces expected line ranges for small C file with includes, commented func, struct, and tricky syntax', () => {
      const cCode = [
        '#include <stdio.h>', // 1
        '#include <stdlib.h>', // 2
        '', // 3
        '// Adds two numbers', // 4
        'int add(int a, int b) {', // 5
        '  /* { */', // 6
        "  char c = '{';", // 7
        '  const char *s = "}";', // 8
        '  return a + b;', // 9
        '}', // 10
        '', // 11
        'struct Point {', // 12
        '  int x;', // 13
        '  int y;', // 14
        '};', // 15
      ].join('\n')

      const chunks = chunkFile('math.c', cCode)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 2,
          heading: null,
          text: '#include <stdio.h>\n#include <stdlib.h>',
        },
        {
          startLine: 4,
          endLine: 10,
          heading: 'int add(int a, int b)',
          text: [
            '// Adds two numbers',
            'int add(int a, int b) {',
            '  /* { */',
            "  char c = '{';",
            '  const char *s = "}";',
            '  return a + b;',
            '}',
          ].join('\n'),
        },
        {
          startLine: 12,
          endLine: 15,
          heading: 'struct Point',
          text: ['struct Point {', '  int x;', '  int y;', '};'].join('\n'),
        },
      ])
    })

    it('attaches multiline comments and declarations directly preceding a block', () => {
      const tsCode = [
        'import { x } from "./x.ts"',
        '',
        '/**',
        ' * Compute widget',
        ' */',
        'export function widget(',
        '  a: number,',
        '  b: number,',
        ') {',
        '  return a * b',
        '}',
      ].join('\n')

      const chunks = chunkFile('widget.ts', tsCode)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 1,
          heading: 'import { x } from "./x.ts"',
          text: 'import { x } from "./x.ts"',
        },
        {
          startLine: 3,
          endLine: 11,
          heading: 'export function widget(',
          text: [
            '/**',
            ' * Compute widget',
            ' */',
            'export function widget(',
            '  a: number,',
            '  b: number,',
            ') {',
            '  return a * b',
            '}',
          ].join('\n'),
        },
      ])
    })

    it('falls back to windows when parsing fails to return to depth 0 (unbalanced)', () => {
      const lines = ['int unclosed() {', '  return 1;']
      for (let i = 3; i <= 200; i++) {
        lines.push(`  int v${i} = ${i};`)
      }
      const cCode = lines.join('\n')

      const chunks = chunkFile('unbalanced.c', cCode, { maxLines: 80 })
      expect(chunks).toHaveLength(3)
      expect(chunks[0]?.startLine).toBe(1)
      expect(chunks[0]?.endLine).toBe(80)
      expect(chunks[0]?.heading).toBeNull()

      expect(chunks[1]?.startLine).toBe(71)
      expect(chunks[1]?.endLine).toBe(150)
      expect(chunks[1]?.heading).toBeNull()

      expect(chunks[2]?.startLine).toBe(141)
      expect(chunks[2]?.endLine).toBe(200)
      expect(chunks[2]?.heading).toBeNull()
    })

    it('windows code blocks longer than maxLines', () => {
      const lines = ['void longFunction() {']
      for (let i = 2; i <= 99; i++) {
        lines.push(`  int x${i} = ${i};`)
      }
      lines.push('}')
      const code = lines.join('\n')

      const chunks = chunkFile('long.js', code, { maxLines: 50 })
      // Total lines = 100. maxLines = 50, step = 40.
      // Window 0: 1..50
      // Window 1: 41..90
      // Window 2: 81..100
      expect(chunks).toHaveLength(3)
      expect(chunks[0]?.startLine).toBe(1)
      expect(chunks[0]?.endLine).toBe(50)
      expect(chunks[1]?.startLine).toBe(41)
      expect(chunks[1]?.endLine).toBe(90)
      expect(chunks[2]?.startLine).toBe(81)
      expect(chunks[2]?.endLine).toBe(100)
    })
  })

  describe('windows', () => {
    it('calculates overlap math for 200-line file with maxLines 80 -> [1-80], [71-150], [141-200]', () => {
      const lines: string[] = []
      for (let i = 1; i <= 200; i++) {
        lines.push(`line ${i}`)
      }
      const text = lines.join('\n')

      const chunks = chunkFile('data.txt', text, { maxLines: 80 })
      expect(chunks).toHaveLength(3)
      expect(chunks[0]).toEqual({
        startLine: 1,
        endLine: 80,
        heading: null,
        text: lines.slice(0, 80).join('\n'),
      })
      expect(chunks[1]).toEqual({
        startLine: 71,
        endLine: 150,
        heading: null,
        text: lines.slice(70, 150).join('\n'),
      })
      expect(chunks[2]).toEqual({
        startLine: 141,
        endLine: 200,
        heading: null,
        text: lines.slice(140, 200).join('\n'),
      })
    })

    it('returns a single chunk for a file shorter than maxLines', () => {
      const lines = ['alpha', 'beta', 'gamma']
      const text = lines.join('\n')

      const chunks = chunkFile('small.csv', text)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 3,
          heading: null,
          text: 'alpha\nbeta\ngamma',
        },
      ])
    })
  })

  describe('general and invariants', () => {
    it('handles empty files and whitespace', () => {
      expect(chunkFile('empty.txt', '')).toEqual([])
      expect(chunkFile('empty.md', '')).toEqual([])
      expect(chunkFile('empty.c', '')).toEqual([])
      expect(chunkFile('crlf.txt', '\r\n')).toEqual([])
      expect(chunkFile('newline.txt', '\n')).toEqual([])
    })

    it('handles trailing newline without creating a phantom empty last line', () => {
      const text = 'line 1\nline 2\n'
      const chunks = chunkFile('trailing.txt', text)
      expect(chunks).toHaveLength(1)
      expect(chunks[0]?.startLine).toBe(1)
      expect(chunks[0]?.endLine).toBe(2)
      expect(chunks[0]?.text).toBe('line 1\nline 2')
    })

    it('normalizes CRLF into LF', () => {
      const text = 'line 1\r\nline 2\r\nline 3\r\n'
      const chunks = chunkFile('crlf.txt', text)
      expect(chunks).toEqual([
        {
          startLine: 1,
          endLine: 3,
          heading: null,
          text: 'line 1\nline 2\nline 3',
        },
      ])
    })

    it('satisfies invariant: text equals lines.slice(start-1, end).join("\\n") for several inputs', () => {
      const inputs = [
        { path: 'doc.md', text: '# H1\nSome text\n## H2\nMore text\n' },
        {
          path: 'code.c',
          text: '#include <stdio.h>\n\n// func\nvoid f() {\n  return;\n}\n',
        },
        {
          path: 'raw.txt',
          text: Array.from({ length: 150 }, (_, i) => `Row ${i + 1}`).join('\r\n'),
        },
        {
          path: 'unbalanced.cpp',
          text: 'void broken() {\n  int a = 1;\n',
        },
      ]

      for (const input of inputs) {
        const normalized = input.text.replaceAll('\r', '')
        const content = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
        const originalLines = content.split('\n')

        const chunks = chunkFile(input.path, input.text)
        for (const chunk of chunks) {
          const expectedSlice = originalLines.slice(chunk.startLine - 1, chunk.endLine).join('\n')
          expect(chunk.text).toBe(expectedSlice)
        }
      }
    })
  })
})
