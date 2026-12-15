import type { HLJSApi, LanguageFn } from 'highlight.js'

type GrammarModule = { default: LanguageFn }

// Each grammar is its own lazy chunk, so pages without code never download highlight.js.
const GRAMMARS: Record<string, () => Promise<GrammarModule>> = {
  bash: () => import('highlight.js/lib/languages/bash'),
  c: () => import('highlight.js/lib/languages/c'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  css: () => import('highlight.js/lib/languages/css'),
  diff: () => import('highlight.js/lib/languages/diff'),
  go: () => import('highlight.js/lib/languages/go'),
  javascript: () => import('highlight.js/lib/languages/javascript'),
  json: () => import('highlight.js/lib/languages/json'),
  makefile: () => import('highlight.js/lib/languages/makefile'),
  markdown: () => import('highlight.js/lib/languages/markdown'),
  python: () => import('highlight.js/lib/languages/python'),
  rust: () => import('highlight.js/lib/languages/rust'),
  sql: () => import('highlight.js/lib/languages/sql'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  x86asm: () => import('highlight.js/lib/languages/x86asm'),
  xml: () => import('highlight.js/lib/languages/xml'),
  yaml: () => import('highlight.js/lib/languages/yaml'),
}

// Grammars that hand parts of their input to another grammar (HTML <script>, JS css`` and
// html`` templates); without these registered, those parts would stay uncoloured.
const EMBEDDED: Record<string, readonly string[]> = {
  javascript: ['css', 'xml'],
  typescript: ['css', 'xml'],
  markdown: ['xml'],
  xml: ['css', 'javascript'],
}

const LANGUAGE_ALIASES: Record<string, string> = {
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  'h++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  sh: 'bash',
  shell: 'bash',
  bash: 'bash',
  zsh: 'bash',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  mkdown: 'markdown',
  mkd: 'markdown',
  mk: 'makefile',
  mak: 'makefile',
  make: 'makefile',
  makefile: 'makefile',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  javascript: 'javascript',
  py: 'python',
  python: 'python',
  gyp: 'python',
  ipython: 'python',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  css: 'css',
  html: 'xml',
  htm: 'xml',
  xhtml: 'xml',
  xml: 'xml',
  svg: 'xml',
  rss: 'xml',
  atom: 'xml',
  xjb: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  plist: 'xml',
  wsf: 'xml',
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

/** The grammar a language name or file extension highlights with, or null when none fits. */
export function resolveLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null
  return LANGUAGE_ALIASES[raw.trim().toLowerCase()] ?? null
}

export function languageFromPath(path: string): string | null {
  const base = path.split('/').at(-1) ?? path
  const lowerBase = base.toLowerCase()
  if (lowerBase === 'makefile' || lowerBase === 'gnumakefile' || lowerBase === 'cmakelists.txt') {
    return 'makefile'
  }
  const dot = lowerBase.lastIndexOf('.')
  if (dot <= 0 || dot === lowerBase.length - 1) return null
  return resolveLanguage(lowerBase.slice(dot + 1))
}

export function languageLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  const normalized = resolveLanguage(raw)
  if (normalized && DISPLAY_LABELS[normalized]) {
    return DISPLAY_LABELS[normalized]
  }
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Closes and reopens multiline `<span>` tags across line breaks so each line renders independently.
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

let core: HLJSApi | null = null
let coreLoad: Promise<HLJSApi> | null = null
const grammarLoads = new Map<string, Promise<LanguageFn>>()
const ready = new Set<string>()

function grammarsFor(language: string): string[] {
  const names = [language]
  for (const name of names) {
    for (const embedded of EMBEDDED[name] ?? []) {
      if (!names.includes(embedded)) names.push(embedded)
    }
  }
  return names
}

function loadCore(): Promise<HLJSApi> {
  if (!coreLoad) {
    // A private instance: anything else importing highlight.js can't change what gets registered.
    const load = import('highlight.js/lib/core').then((module) => module.default.newInstance())
    load.catch(() => {
      coreLoad = null
    })
    coreLoad = load
  }
  return coreLoad
}

function loadGrammar(name: string): Promise<LanguageFn> {
  const cached = grammarLoads.get(name)
  if (cached !== undefined) return cached
  const importGrammar = GRAMMARS[name]
  if (!importGrammar) return Promise.reject(new Error(`no grammar for ${name}`))
  const load = importGrammar().then((module) => module.default)
  load.catch(() => grammarLoads.delete(name))
  grammarLoads.set(name, load)
  return load
}

/** True when `highlightCode` would colour this language now, or when it never will. */
export function highlighterReady(language: string | null | undefined): boolean {
  const lang = resolveLanguage(language)
  return !lang || lang === 'plaintext' || ready.has(lang)
}

/** Downloads the grammars a language needs; rejects when a download fails (retried next call). */
export async function loadHighlighter(language: string | null | undefined): Promise<void> {
  const lang = resolveLanguage(language)
  if (highlighterReady(lang) || !lang) return
  const names = grammarsFor(lang)
  const [hljs, grammars] = await Promise.all([loadCore(), Promise.all(names.map(loadGrammar))])
  names.forEach((name, index) => {
    const grammar = grammars[index]
    if (grammar && !hljs.getLanguage(name)) hljs.registerLanguage(name, grammar)
  })
  core = hljs
  ready.add(lang)
}

/** Highlighted HTML once `loadHighlighter` has finished for the language, escaped text before. */
export function highlightCode(code: string, language?: string | null): string {
  const lang = resolveLanguage(language)
  if (!core || !lang || !ready.has(lang) || code.length > MAX_HIGHLIGHT_CHARS) {
    return escapeHtml(code)
  }
  try {
    return core.highlight(code, { language: lang, ignoreIllegals: true }).value
  } catch {
    return escapeHtml(code)
  }
}

export function highlightCodeLines(text: string, language?: string | null): string[] {
  if (text.length === 0) return []
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text
  const html = highlightCode(trimmed, language)
  return splitHighlightedHtmlLines(html)
}
