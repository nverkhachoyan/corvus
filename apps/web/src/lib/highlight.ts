import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import makefile from 'highlight.js/lib/languages/makefile'
import markdown from 'highlight.js/lib/languages/markdown'
import plaintext from 'highlight.js/lib/languages/plaintext'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import x86asm from 'highlight.js/lib/languages/x86asm'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('makefile', makefile)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('python', python)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('go', go)
hljs.registerLanguage('json', json)
hljs.registerLanguage('yaml', yaml)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('css', css)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('x86asm', x86asm)
hljs.registerLanguage('plaintext', plaintext)

const LANGUAGE_ALIASES: Record<string, string> = {
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  sh: 'bash',
  shell: 'bash',
  bash: 'bash',
  zsh: 'bash',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  mk: 'makefile',
  make: 'makefile',
  makefile: 'makefile',
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  javascript: 'javascript',
  py: 'python',
  python: 'python',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  json: 'json',
  jsonc: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  css: 'css',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svg: 'xml',
  diff: 'diff',
  patch: 'diff',
  asm: 'x86asm',
  s: 'x86asm',
  x86asm: 'x86asm',
  txt: 'plaintext',
  text: 'plaintext',
  plaintext: 'plaintext',
}

const DISPLAY_LABELS: Record<string, string> = {
  c: 'C',
  cpp: 'C++',
  bash: 'Shell',
  markdown: 'Markdown',
  makefile: 'Makefile',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  python: 'Python',
  rust: 'Rust',
  go: 'Go',
  json: 'JSON',
  yaml: 'YAML',
  sql: 'SQL',
  css: 'CSS',
  xml: 'HTML',
  diff: 'Diff',
  x86asm: 'Assembly',
  plaintext: 'Text',
}

export function normalizeLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null
  const key = raw.trim().toLowerCase()
  return LANGUAGE_ALIASES[key] ?? (hljs.getLanguage(key) ? key : null)
}

export function languageFromPath(path: string): string | null {
  const base = path.split('/').at(-1) ?? path
  const lowerBase = base.toLowerCase()
  if (lowerBase === 'makefile' || lowerBase === 'gnumakefile' || lowerBase === 'cmakelists.txt') {
    return 'makefile'
  }
  const dot = lowerBase.lastIndexOf('.')
  if (dot <= 0 || dot === lowerBase.length - 1) return null
  return normalizeLanguage(lowerBase.slice(dot + 1))
}

export function languageLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  const normalized = normalizeLanguage(raw)
  if (normalized && DISPLAY_LABELS[normalized]) {
    return DISPLAY_LABELS[normalized]
  }
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Splits highlighted HTML by newline while properly closing and reopening any
 * `<span>` tags that span multiple lines (such as C block comments or strings).
 */
export function splitHighlightedHtmlLines(html: string): string[] {
  const rawLines = html.split('\n')
  const openTags: string[] = []
  const result: string[] = []

  const tagRe = /<\/?span(?:\s+[^>]*)?>/g

  for (const rawLine of rawLines) {
    const prefix = openTags.join('')
    tagRe.lastIndex = 0
    for (const match of rawLine.matchAll(tagRe)) {
      const tag = match[0]
      if (tag.startsWith('</')) {
        openTags.pop()
      } else {
        openTags.push(tag)
      }
    }
    const suffix = '</span>'.repeat(openTags.length)
    result.push(`${prefix}${rawLine}${suffix}`)
  }

  return result
}

const MAX_HIGHLIGHT_CHARS = 300_000

/** Highlights an entire code block and returns safe HTML. */
export function highlightCode(code: string, language?: string | null): string {
  const lang = normalizeLanguage(language)
  if (!lang || lang === 'plaintext' || code.length > MAX_HIGHLIGHT_CHARS) {
    return escapeHtml(code)
  }
  try {
    return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
  } catch {
    return escapeHtml(code)
  }
}

/**
 * Highlights `text` and returns one HTML string per line, preserving valid span
 * nesting across multiline tokens so each line can render inside a table row.
 */
export function highlightCodeLines(text: string, language?: string | null): string[] {
  if (text.length === 0) return []
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text
  const html = highlightCode(trimmed, language)
  return splitHighlightedHtmlLines(html)
}
