#!/usr/bin/env node
/**
 * One-off: converts a chapter of the learn/ companion site (Astro + MDX) into a guide folder
 * Corvus can add with `corvus guide add` (ADR-0008). Not part of Corvus itself; once Corvus
 * writes guides, this can go.
 *
 *   node scripts/import-learn-guide.mjs <study-repo> <chapter-number> <out-folder>
 *
 * Book citations (<BookRef p="259" />) become links to the transcription's lines for that
 * printed page, found from its `<!-- source: … book-page: N -->` markers. Outside sources
 * (<ExtRef>) become links, <Term> bold text, and <Check>, <Predict>, <Callout> and <KeyIdeas>
 * Markdown directive blocks. Interactive explorers become `explorer` blocks for the ones Corvus
 * has (ADR-0012) and link cards to the published site for any others.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'

const SITE = 'https://learn.nverk.me'
const BOOK_SOURCE = 'sysprog'
const BOOK_DIR = 'chapters/chapters'

const [repo, chapterArg, outDir] = process.argv.slice(2)
if (!repo || !chapterArg || !outDir) {
  console.error('Usage: node scripts/import-learn-guide.mjs <study-repo> <chapter> <out-folder>')
  process.exit(2)
}
const chapter = `ch${String(Number(chapterArg)).padStart(2, '0')}`
const learn = join(repo, 'learn')
const YAML = createRequire(join(learn, 'package.json'))('yaml')

const problems = []

// --- Printed pages -> transcription lines -----------------------------------------------------

/** page label -> { file, start, end } (1-based, inclusive) */
const pages = new Map()
for (const file of readdirSync(join(repo, BOOK_DIR))
  .filter((f) => f.endsWith('.md'))
  .sort()) {
  const lines = readFileSync(join(repo, BOOK_DIR, file), 'utf8').split('\n')
  const markers = []
  lines.forEach((line, i) => {
    const m = /<!-- source:.*\|\s*book-page:\s*([^\s|]+)\s*-->/.exec(line)
    if (m) markers.push({ page: m[1], line: i + 1 })
  })
  markers.forEach((m, i) => {
    const end = (markers[i + 1]?.line ?? lines.length + 1) - 1
    if (!pages.has(m.page)) pages.set(m.page, { file, start: m.line, end })
  })
}

function bookRef(p, what) {
  // "254, 258" cites two places: a link for each.
  if (p.includes(',')) {
    const [head, ...rest] = p.split(',').map((s) => s.trim())
    return [bookRef(head, what), ...rest.map((q) => bookRef(q))].join(', ')
  }
  const [first, last] = p.split(/[–-]/).map((s) => s.trim())
  const label = `${what ? `${what}, ` : ''}${last ? 'pp.' : 'p.'} ${p}`
  const a = pages.get(first)
  const b = last ? pages.get(last) : a
  if (!a || !b) {
    problems.push(`no transcription lines for page ${p}`)
    return label
  }
  const end = b.file === a.file ? b.end : a.end
  return `[${label}](${BOOK_SOURCE}:${BOOK_DIR}/${a.file}#L${a.start}-${end})`
}

// --- Outline ------------------------------------------------------------------------------------

const outline = YAML.parse(
  readFileSync(join(learn, 'src/content/chapters', `${chapter}.yaml`), 'utf8'),
)
const written = outline.sections.filter((s) => s.status === 'draft' || s.status === 'reviewed')
const fileFor = new Map(
  written.map((s, i) => [s.slug, `${String(i + 1).padStart(2, '0')}-${s.slug}.md`]),
)

// --- Attributes and inline markup ---------------------------------------------------------------

/** Attributes of a JSX tag's text: strings ("…") and expressions ({…}), as raw strings. */
function attributes(tag) {
  const attrs = {}
  let i = /^<[A-Za-z0-9.]+/.exec(tag)?.[0].length ?? 0
  while (i < tag.length) {
    const m = /^\s*([A-Za-z_:][\w:.-]*)/.exec(tag.slice(i))
    if (!m) break
    const name = m[1]
    i += m[0].length
    if (tag[i] !== '=') {
      attrs[name] = true
      continue
    }
    i++
    if (tag[i] === '"') {
      const close = tag.indexOf('"', i + 1)
      attrs[name] = tag.slice(i + 1, close)
      i = close + 1
    } else if (tag[i] === '{') {
      let depth = 0
      let j = i
      let quote = null
      for (; j < tag.length; j++) {
        const c = tag[j]
        if (quote) {
          if (c === '\\') j++
          else if (c === quote) quote = null
        } else if (c === '"' || c === "'" || c === '`') quote = c
        else if (c === '{') depth++
        else if (c === '}' && --depth === 0) break
      }
      attrs[name] = { expr: tag.slice(i + 1, j) }
      i = j + 1
    }
  }
  return attrs
}

function inline(text, sources) {
  // Terms may wrap a code span, so they go first; then code spans are left alone and the prose
  // between them transformed.
  return text
    .replace(/<Term(?:\s[^>]*)?>([\s\S]*?)<\/Term>/g, (_, t) => `**${t}**`)
    .split(/(`[^`\n]*`)/)
    .map((part, idx) => {
      if (idx % 2 === 1) return part
      return part
        .replace(/<BookRef\s[^>]*?\/>/g, (tag) => {
          const a = attributes(tag)
          return bookRef(a.p, typeof a.what === 'string' ? a.what : undefined)
        })
        .replace(/<ExtRef\s[^>]*?\/>/g, (tag) => {
          const a = attributes(tag)
          const src = sources.get(a.id)
          const short = src?.short ?? a.id
          const loc = typeof a.loc === 'string' && !short.includes(a.loc) ? a.loc : null
          const label = loc ? `${short}, ${loc}` : short
          if (!src?.url) {
            problems.push(`unknown outside source ${a.id}`)
            return label
          }
          return `[${label}](${src.url})`
        })
        .replace(/\]\(\/(ch\d\d)\/([a-z0-9-]+)\/?(#[^)]*)?\)/g, (_all, ch, slug, hash) => {
          const file = ch === chapter ? fileFor.get(slug) : undefined
          return file ? `](${file}${hash ?? ''})` : `](${SITE}/${ch}/${slug}/${hash ?? ''})`
        })
    })
    .join('')
}

// --- Block structure ----------------------------------------------------------------------------

const BLOCK_OPEN = /^<(Callout|Check|KeyIdeas|Wide|Fragment|div)\b[^>]*>$/
const BLOCK_CLOSE = /^<\/(Callout|Check|KeyIdeas|Wide|Fragment|div)>$/
const SELF_CLOSING = /^<([A-Z][A-Za-z0-9]*)\b/

function parseBody(lines) {
  const root = { type: 'root', children: [] }
  const stack = [root]
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const t = line.trim()
    const top = stack[stack.length - 1]
    if (fence) {
      top.children.push(line)
      if (t.startsWith(fence)) fence = null
      continue
    }
    const f = /^(`{3,}|~{3,})/.exec(t)
    if (f) {
      fence = f[1]
      top.children.push(line)
      continue
    }
    if (BLOCK_OPEN.test(t)) {
      const name = BLOCK_OPEN.exec(t)[1]
      const node = { type: name, attrs: attributes(t.slice(0, -1)), children: [] }
      top.children.push(node)
      stack.push(node)
      continue
    }
    if (BLOCK_CLOSE.test(t)) {
      stack.pop()
      continue
    }
    if (SELF_CLOSING.test(t) && !/^<(BookRef|ExtRef|Term)\b/.test(t)) {
      // A self-closing component, possibly over several lines.
      let tag = t
      while (!/\/>\s*$/.test(tag) && i + 1 < lines.length) tag += `\n${lines[++i].trim()}`
      const name = SELF_CLOSING.exec(t)[1]
      top.children.push({ type: 'leaf', name, attrs: attributes(tag.replace(/\/>\s*$/, '')) })
      continue
    }
    top.children.push(line)
  }
  return root
}

function dedent(lines) {
  const indents = lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)[0].length)
  const n = indents.length ? Math.min(...indents) : 0
  return lines.map((l) => l.slice(Math.min(n, /^ */.exec(l)[0].length)))
}

/**
 * learn/ components that Corvus has as explorers (ADR-0012): their catalog name and which of
 * their props become which parameters. Others stay link cards to the site.
 */
const EXPLORERS = {
  DiskGeometry3D: { name: 'disk-geometry', params: { focus: 'focus', initialMode: 'highlight' } },
  SurfaceMap: { name: 'surface-map' },
  SeqVsRandom: { name: 'seq-vs-random' },
  IoLayers: { name: 'io-layers' },
  PartitionPlanner: { name: 'partition-planner' },
  FsPartitionLayout: { name: 'fs-group-layout' },
  FsInodePointers: { name: 'inode-pointers' },
  FsLocalitySim: { name: 'fs-locality' },
  FsBlockTradeoff: { name: 'block-size-tradeoff' },
  KfsCreate: { name: 'kernel-create' },
  VfsDispatch: { name: 'vfs-dispatch' },
  StatExplorer: { name: 'stat-fields' },
  ModeDecoder: { name: 'mode-decoder' },
  ModeWalkthrough: { name: 'mode-walkthrough' },
  StatxMask: { name: 'statx-mask' },
  SplStatWalk: { name: 'spl-stat-walk' },
  StatfsHybrid: { name: 'statfs-hybrid' },
}

const escapeLabel = (s) => s.replace(/([[\]])/g, '\\$1')

const WORDS = {
  Fs: 'filesystem',
  Vfs: 'VFS',
  Io: 'I/O',
  Kfs: 'kernel filesystem',
  Seq: 'sequential',
  Spl: 'spl',
  Statx: 'statx',
  Statfs: 'statfs',
  Vs: 'vs',
  '3D': '3D',
}

/** `FsLocalitySim` -> `Filesystem locality sim`. */
function prettyName(name) {
  const words = name.match(/[A-Z][a-z]*|\d+D?/g) ?? [name]
  const text = words.map((w) => WORDS[w] ?? w.toLowerCase()).join(' ')
  return text[0].toUpperCase() + text.slice(1)
}

/** Renders a node; returns { lines, depth } where depth is its directive nesting. */
function render(node, ctx) {
  if (node.type === 'leaf') return renderLeaf(node, ctx)
  // Text lines of this node are dedented together; child blocks render on their own.
  const out = []
  let depth = 0
  let run = []
  const flush = () => {
    out.push(...dedent(run).map((l) => inline(l, ctx.sources)))
    run = []
  }
  const parts = []
  for (const child of node.children) {
    if (typeof child === 'string') run.push(child)
    else {
      flush()
      const r = render(child, ctx)
      depth = Math.max(depth, r.depth)
      parts.push(out.length)
      out.push('', ...r.lines, '')
    }
  }
  flush()
  const body = trimBlank(out)
  const fence = (d) => ':'.repeat(3 + d)
  switch (node.type) {
    case 'root':
    case 'Wide':
    case 'div':
      return { lines: body, depth }
    case 'Callout': {
      const title = typeof node.attrs.title === 'string' ? `[${escapeLabel(node.attrs.title)}]` : ''
      const kind = typeof node.attrs.kind === 'string' ? `{kind=${node.attrs.kind}}` : ''
      return {
        lines: [`${fence(depth)}callout${title}${kind}`, ...body, fence(depth)],
        depth: depth + 1,
      }
    }
    case 'KeyIdeas':
      return { lines: [`${fence(depth)}key-ideas`, ...body, fence(depth)], depth: depth + 1 }
    case 'Fragment':
      return { lines: [`${fence(depth)}answer`, ...body, fence(depth)], depth: depth + 1 }
    case 'Check':
      return { lines: [`${fence(depth)}check`, ...body, fence(depth)], depth: depth + 1 }
    default:
      problems.push(`unhandled block ${node.type}`)
      return { lines: body, depth }
  }
}

function renderLeaf(node, ctx) {
  if (node.name === 'Predict') {
    const question = node.attrs.question
    // The options are a literal from the learner's own repository.
    const options = Function(`"use strict"; return (${node.attrs.options.expr})`)()
    const lines = ['::::predict', inline(question, ctx.sources), '']
    for (const o of options) {
      lines.push(`:::option[${escapeLabel(o.label)}]${o.correct ? '{correct}' : ''}`)
      lines.push(inline(o.feedback, ctx.sources), ':::', '')
    }
    lines.push('::::')
    return { lines, depth: 2 }
  }
  const explorer = EXPLORERS[node.name]
  if (explorer) {
    const attrs = [`name=${explorer.name}`]
    for (const [from, to] of Object.entries(explorer.params ?? {})) {
      if (typeof node.attrs[from] === 'string') attrs.push(`${to}=${node.attrs[from]}`)
    }
    return { lines: [`::explorer{${attrs.join(' ')}}`], depth: 0 }
  }
  problems.push(`no Corvus explorer for ${node.name}; linked to the site instead`)
  const href = `${SITE}/${chapter}/${ctx.slug}/`
  return {
    lines: [`::interactive[${prettyName(node.name)}]{href="${href}"}`],
    depth: 0,
  }
}

function trimBlank(lines) {
  const out = []
  for (const l of lines) {
    if (l.trim() === '' && (out.length === 0 || out[out.length - 1].trim() === '')) continue
    out.push(l)
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop()
  return out
}

// --- Sections -----------------------------------------------------------------------------------

mkdirSync(outDir, { recursive: true })

/** Each section's front matter, for guide.yaml; the Markdown files hold only the text. */
const sectionMeta = written.map((section) => {
  const raw = readFileSync(
    join(learn, 'src/content/sections', chapter, `${section.slug}.mdx`),
    'utf8',
  )
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(raw)
  const meta = fm ? YAML.parse(fm[1]) : {}
  const body = (fm ? raw.slice(fm[0].length) : raw)
    .split('\n')
    .filter((l) => !/^import\s.+from\s/.test(l))
  const sources = new Map((meta.sources ?? []).map((s) => [s.id, s]))
  const content = render(parseBody(body), { sources, slug: section.slug }).lines
  writeFileSync(join(outDir, fileFor.get(section.slug)), `${content.join('\n')}\n`)
  return {
    file: fileFor.get(section.slug),
    slug: section.slug,
    title: meta.title ?? section.title,
    description: meta.description ?? null,
    pages: section.pages,
    covers: section.covers,
    status: section.status,
    objectives: meta.objectives ?? [],
    sources: (meta.sources ?? []).map((s) => ({
      id: s.id,
      short: s.short,
      title: s.title,
      url: s.url,
      by: s.by ?? null,
      usedFor: s.usedFor ?? null,
    })),
  }
})

// --- Metadata -----------------------------------------------------------------------------------

const guideYaml = {
  title: `Chapter ${outline.number}: ${outline.title}`,
  summary: outline.summary,
  chapter: outline.number,
  book: { source: BOOK_SOURCE, path: `${BOOK_DIR}/${outline.source}`, pages: outline.pages },
  origin: {
    kind: 'imported',
    from: `learn/src/content/sections/${chapter}`,
    site: `${SITE}/${chapter}/`,
  },
  sections: sectionMeta,
}
writeFileSync(join(outDir, 'guide.yaml'), YAML.stringify(guideYaml, { lineWidth: 0 }))

console.log(`${written.length} sections → ${outDir} (${basename(outDir)})`)
if (problems.length) {
  console.error(`${problems.length} problems:\n${[...new Set(problems)].join('\n')}`)
  process.exitCode = 1
}
