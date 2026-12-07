import type { TagCountDto } from '@corvus/shared/books'
import type { NotebookFileDto } from '@corvus/shared/notebooks'
import type { SourceDto } from '@corvus/shared/sources'
import type { ChatContext } from '../../state/draft.ts'
import {
  type ComposerMenuIconKind,
  isCommandAvailable,
  isToolAvailable,
  type NotebookCapabilities,
  SLASH_COMMANDS,
  type SlashCommand,
  TOOL_MENTIONS,
} from './composerCatalog.logic.ts'

type ComposerMenuGroup = 'Study' | 'Tools' | 'Chat' | 'Files' | 'Book sections' | 'Sources' | 'Tags'

type ComposerMenuSelection =
  | { kind: 'command'; command: SlashCommand }
  | {
      kind: 'context'
      context: ChatContext
      inlineText: string
    }

export type ComposerMenuItem = {
  id: string
  group: ComposerMenuGroup
  title: string
  subtitle?: string
  meta?: string
  metaTone?: 'warning' | 'muted'
  icon: ComposerMenuIconKind
  monoTitle?: boolean
  monoSubtitle?: boolean
  selection: ComposerMenuSelection
}

export type ComposerMenuSection = {
  label: ComposerMenuGroup
  entries: { item: ComposerMenuItem; index: number }[]
}

function matchScore(query: string, candidates: readonly (string | null | undefined)[]): number {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return 1

  let best = 0
  for (let i = 0; i < candidates.length; i++) {
    const raw = candidates[i]
    if (!raw) continue
    const text = raw.toLowerCase()
    const fieldBoost = i === 0 ? 10 : 0

    if (text === q) {
      best = Math.max(best, 100 + fieldBoost)
      continue
    }
    if (text.startsWith(q)) {
      best = Math.max(best, 80 + fieldBoost)
      continue
    }
    const idx = text.indexOf(q)
    if (idx !== -1) {
      const prev = text[idx - 1]
      const atBoundary =
        prev === '/' || prev === ':' || prev === '-' || prev === '_' || prev === ' '
      best = Math.max(best, (atBoundary ? 65 : 45) + fieldBoost)
      continue
    }

    // Subsequence fuzzy match (e.g. `lbc` -> `load_buf.c`).
    let qi = 0
    for (let ti = 0; ti < text.length && qi < q.length; ti++) {
      if (text[ti] === q[qi]) qi++
    }
    if (qi === q.length) {
      best = Math.max(best, 20 + fieldBoost)
    }
  }
  return best
}

const CODE_EXT_RE =
  /\.(?:c|h|cc|cpp|hpp|rs|go|py|ts|tsx|js|jsx|mjs|cjs|java|kt|rb|sh|bash|zsh|sql|css|scss|html|json|yaml|yml|toml|Makefile|mk)$/i

function isCodePath(path: string): boolean {
  const name = path.split('/').at(-1) ?? path
  return name === 'Makefile' || CODE_EXT_RE.test(name)
}

function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

export function buildSlashMenuItems(query: string, caps: NotebookCapabilities): ComposerMenuItem[] {
  const scored: { item: ComposerMenuItem; score: number; order: number }[] = []
  const available = SLASH_COMMANDS.filter((cmd) => isCommandAvailable(cmd, caps))

  for (let i = 0; i < available.length; i++) {
    const cmd = available[i]
    if (!cmd) continue
    const score = matchScore(query, [cmd.name, cmd.label, ...(cmd.aliases ?? []), cmd.description])
    if (score === 0) continue
    scored.push({
      score,
      order: i,
      item: {
        id: cmd.id,
        group: cmd.group,
        title: `/${cmd.name}`,
        subtitle: cmd.description,
        meta: cmd.kind === 'action' ? 'action' : undefined,
        icon: cmd.icon,
        monoTitle: true,
        selection: { kind: 'command', command: cmd },
      },
    })
  }

  if (query.trim().length > 0) {
    scored.sort((a, b) => b.score - a.score || a.order - b.order)
  }
  return scored.map((s) => s.item)
}

type MentionCategoryFilter = 'files' | 'sections' | 'sources' | 'tags' | 'tools' | null

function parseMentionFilter(rawQuery: string): { filter: MentionCategoryFilter; query: string } {
  const match = /^(files?|sections?|books?|sources?|tags?|tools?):(.*)$/i.exec(rawQuery)
  if (!match?.[1]) return { filter: null, query: rawQuery }
  const key = match[1].toLowerCase()
  const rest = match[2] ?? ''
  if (key.startsWith('file')) return { filter: 'files', query: rest }
  if (key.startsWith('sec') || key.startsWith('book')) return { filter: 'sections', query: rest }
  if (key.startsWith('source')) return { filter: 'sources', query: rest }
  if (key.startsWith('tag')) return { filter: 'tags', query: rest }
  if (key.startsWith('tool')) return { filter: 'tools', query: rest }
  return { filter: null, query: rawQuery }
}

function sourceIcon(kind: SourceDto['kind']): ComposerMenuIconKind {
  if (kind === 'git') return 'git'
  if (kind === 'book') return 'book'
  if (kind === 'folder') return 'folder'
  return 'file'
}

function sourceMeta(source: SourceDto): string {
  if (source.kind === 'book') {
    const ch = source.book?.chapters.length ?? 0
    return ch > 0 ? `${ch} ${ch === 1 ? 'chapter' : 'chapters'}` : 'book'
  }
  if (source.kind === 'git') {
    return source.git?.uncommitted ? `±${source.git.uncommitted}` : `${source.files} files`
  }
  if (source.kind === 'file') return 'upload'
  return `${source.files} files`
}

function gitChangeMap(sources: readonly SourceDto[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const source of sources) {
    if (!source.git) continue
    for (const change of source.git.changes) {
      const code = change.status.trim()
      if (code) map.set(`${source.id}:${change.path}`, code)
    }
  }
  return map
}

type BuildMentionItemsInput = {
  query: string
  files: readonly NotebookFileDto[]
  sources: readonly SourceDto[]
  tags: readonly TagCountDto[]
  caps: NotebookCapabilities
  limit?: number
}

export function buildMentionItems({
  query,
  files,
  sources,
  tags,
  caps,
  limit,
}: BuildMentionItemsInput): ComposerMenuItem[] {
  const { filter, query: term } = parseMentionFilter(query)
  const hasTerm = term.trim().length > 0
  const changes = gitChangeMap(sources)

  const fileItems: { item: ComposerMenuItem; score: number }[] = []
  const sectionItems: { item: ComposerMenuItem; score: number }[] = []
  const sourceItems: { item: ComposerMenuItem; score: number }[] = []
  const tagItems: { item: ComposerMenuItem; score: number }[] = []
  const toolItems: { item: ComposerMenuItem; score: number }[] = []

  if (filter === null || filter === 'files' || filter === 'sections') {
    for (const f of files) {
      const isSection = f.sourceKind === 'book'
      if (filter === 'files' && isSection) continue
      if (filter === 'sections' && !isSection) continue

      const name = isSection ? (f.title ?? fileName(f.path)) : fileName(f.path)
      const changeCode = changes.get(f.ref)
      const baseScore = matchScore(term, [name, f.path, f.ref, f.detail])
      if (baseScore === 0) continue

      // Boost uncommitted git files so active work floats to the top.
      const score = baseScore + (changeCode ? 15 : 0)

      if (isSection) {
        const label = f.detail ? `${name} · ${f.detail}` : name
        sectionItems.push({
          score,
          item: {
            id: `section:${f.ref}`,
            group: 'Book sections',
            title: name,
            subtitle: f.detail ? `${f.sourceId} · ${f.detail}` : f.ref,
            icon: 'book',
            selection: {
              kind: 'context',
              context: { ref: f.ref, label, quote: null, kind: 'section' },
              inlineText: `\`${f.ref}\` `,
            },
          },
        })
      } else {
        fileItems.push({
          score,
          item: {
            id: `file:${f.ref}`,
            group: 'Files',
            title: name,
            subtitle: f.ref,
            meta: changeCode,
            metaTone: changeCode ? 'warning' : undefined,
            icon: isCodePath(f.path) ? 'code' : 'file',
            monoTitle: true,
            monoSubtitle: true,
            selection: {
              kind: 'context',
              context: { ref: f.ref, label: name, quote: null, kind: 'file' },
              inlineText: `\`${f.ref}\` `,
            },
          },
        })
      }
    }
  }

  if (filter === null || filter === 'sources') {
    for (const src of sources) {
      const title = src.kind === 'book' ? (src.book?.title ?? src.id) : src.id
      const score = matchScore(term, [src.id, title, src.kind])
      if (score === 0) continue
      const ref = src.kind === 'file' && src.file ? `${src.id}:${src.file.path}` : `${src.id}:`
      sourceItems.push({
        score,
        item: {
          id: `source:${src.id}`,
          group: 'Sources',
          title,
          subtitle: src.kind === 'book' ? src.id : src.kind,
          meta: sourceMeta(src),
          metaTone: src.git?.uncommitted ? 'warning' : 'muted',
          icon: sourceIcon(src.kind),
          monoTitle: src.kind !== 'book',
          selection: {
            kind: 'context',
            context: { ref, label: title, quote: null, kind: 'source' },
            inlineText: `\`${ref}\` `,
          },
        },
      })
    }
  }

  if (filter === null || filter === 'tags') {
    for (const t of tags) {
      const label = `#${t.tag}`
      const score = matchScore(term, [t.tag, label])
      if (score === 0) continue
      tagItems.push({
        score,
        item: {
          id: `tag:${t.tag}`,
          group: 'Tags',
          title: label,
          subtitle: `${t.count} ${t.count === 1 ? 'passage' : 'passages'}`,
          icon: 'tag',
          monoTitle: true,
          selection: {
            kind: 'context',
            context: { ref: label, label, quote: null, kind: 'tag' },
            inlineText: `${label} `,
          },
        },
      })
    }
  }

  if (filter === null || filter === 'tools') {
    for (const tool of TOOL_MENTIONS) {
      if (!isToolAvailable(tool, caps)) continue
      const score = matchScore(term, [
        tool.name,
        tool.label,
        ...(tool.aliases ?? []),
        tool.description,
      ])
      if (score === 0) continue
      toolItems.push({
        score,
        item: {
          id: `tool:${tool.name}`,
          group: 'Tools',
          title: tool.label,
          subtitle: tool.description,
          meta: tool.name,
          icon: tool.icon,
          selection: {
            kind: 'context',
            context: { ref: tool.name, label: tool.label, quote: null, kind: 'tool' },
            inlineText: `\`${tool.name}\` `,
          },
        },
      })
    }
  }

  fileItems.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
  sectionItems.sort((a, b) => b.score - a.score)
  sourceItems.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
  tagItems.sort((a, b) => b.score - a.score)
  toolItems.sort((a, b) => b.score - a.score)

  const fileLimit = limit ?? (filter === 'files' ? 40 : hasTerm ? 12 : 8)
  const sectionLimit = limit ?? (filter === 'sections' ? 40 : hasTerm ? 10 : 6)
  const sourceLimit = limit ?? (filter === 'sources' ? 30 : 6)
  const tagLimit = limit ?? (filter === 'tags' ? 40 : 6)
  const toolLimit = limit ?? (filter === 'tools' ? 30 : hasTerm ? 8 : 6)

  return [
    ...fileItems.slice(0, fileLimit).map((e) => e.item),
    ...sectionItems.slice(0, sectionLimit).map((e) => e.item),
    ...sourceItems.slice(0, sourceLimit).map((e) => e.item),
    ...tagItems.slice(0, tagLimit).map((e) => e.item),
    ...toolItems.slice(0, toolLimit).map((e) => e.item),
  ]
}

export function buildTagMenuItems(
  tags: readonly TagCountDto[],
  query: string,
  limit = 40,
): ComposerMenuItem[] {
  const scored: { item: ComposerMenuItem; score: number }[] = []
  for (const t of tags) {
    const label = `#${t.tag}`
    const score = matchScore(query, [t.tag, label])
    if (score === 0) continue
    scored.push({
      score,
      item: {
        id: `tag:${t.tag}`,
        group: 'Tags',
        title: label,
        subtitle: `${t.count} ${t.count === 1 ? 'passage' : 'passages'}`,
        icon: 'tag',
        monoTitle: true,
        selection: {
          kind: 'context',
          context: { ref: label, label, quote: null, kind: 'tag' },
          inlineText: `${label} `,
        },
      },
    })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.item)
}

export function groupComposerMenuItems(items: readonly ComposerMenuItem[]): ComposerMenuSection[] {
  const sections: ComposerMenuSection[] = []
  const byLabel = new Map<ComposerMenuGroup, ComposerMenuSection>()
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item) continue
    let section = byLabel.get(item.group)
    if (!section) {
      section = { label: item.group, entries: [] }
      byLabel.set(item.group, section)
      sections.push(section)
    }
    section.entries.push({ item, index: i })
  }
  return sections
}
