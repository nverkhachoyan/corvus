import { describeScope, formatScore } from '@corvus/client/artifacts'
import { shortRefLabel } from '@corvus/client/refs'
import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared/artifacts'
import type { ThreadDto } from '@corvus/shared/chat'
import type { ExplorerSummaryDto } from '@corvus/shared/explorers'
import type { PodcastSummaryDto } from '@corvus/shared/podcasts'
import type { SearchHitDto, SourceDto } from '@corvus/shared/sources'
import { modKey } from '../../lib/platform.ts'
import { foldText } from '../../lib/textMatch.ts'
import type { ThemePreference } from '../../lib/theme.ts'
import { formatShortAge } from '../../lib/time.ts'

type PaletteGroup = 'Code & notes' | 'Chats' | 'Library' | 'Actions'

export type PaletteIconKind =
  | 'code'
  | 'thread'
  | 'quiz'
  | 'flashcards'
  | 'podcast'
  | 'explorer'
  | 'book'
  | 'due'
  | 'new-chat'
  | 'add-source'
  | 'browse'
  | 'sources'
  | 'sidebar'
  | 'panel'
  | 'settings'
  | 'home'
  | 'theme-light'
  | 'theme-dark'
  | 'theme-system'
  | 'shortcuts'

export type PaletteCommand =
  | { readonly type: 'ref'; readonly ref: string }
  | { readonly type: 'thread'; readonly threadId: string }
  | { readonly type: 'artifact'; readonly artifactId: string }
  | { readonly type: 'podcast'; readonly podcastId: string }
  | { readonly type: 'explorer'; readonly explorerId: string }
  | { readonly type: 'book'; readonly bookId: string }
  | { readonly type: 'due' }
  | { readonly type: 'new-chat' }
  | { readonly type: 'add-source' }
  | { readonly type: 'tool'; readonly kind: ArtifactKind }
  | { readonly type: 'sources' }
  | { readonly type: 'toggle-sidebar' }
  | { readonly type: 'toggle-panel' }
  | { readonly type: 'settings' }
  | { readonly type: 'home' }
  | { readonly type: 'set-theme'; readonly theme: ThemePreference }
  | { readonly type: 'shortcuts' }

export type PaletteItemData = {
  readonly id: string
  readonly group: PaletteGroup
  readonly title: string
  readonly subtitle?: string
  readonly snippet?: string
  readonly prose?: boolean
  readonly meta?: string
  readonly shortcut?: string
  readonly icon: PaletteIconKind
  readonly command: PaletteCommand
}

export type PaletteGroupBucket = {
  readonly label: PaletteGroup
  readonly entries: readonly { readonly item: PaletteItemData; readonly index: number }[]
}

export type SnippetPart = {
  readonly text: string
  readonly highlight: boolean
}

export function matchesPaletteQuery(
  needle: string,
  ...fields: (string | null | undefined)[]
): boolean {
  if (!needle) return true
  const hay = foldText(fields.filter((f): f is string => Boolean(f)).join(' '))
  return foldText(needle)
    .split(/\s+/)
    .filter(Boolean)
    .every((tok) => hay.includes(tok))
}

export function splitSnippetParts(snippet: string): SnippetPart[] {
  const cleaned = snippet.replace(/\s+/g, ' ').trim()
  if (!cleaned.includes('«')) return [{ text: cleaned, highlight: false }]
  return cleaned
    .split(/(«[^»]+»)/g)
    .filter((part) => part.length > 0)
    .map((part) =>
      part.startsWith('«') && part.endsWith('»')
        ? { text: part.slice(1, -1), highlight: true }
        : { text: part, highlight: false },
    )
}

const MARKDOWN_PATH_RE = /\.(md|mdx|markdown)$/i

export function plainMarkdownSnippet(snippet: string): string {
  return snippet
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/(^|\s|…)#{1,6}(?=\s)/g, '$1')
    .replace(/(^|\s|…)(?:[-*+]|\d+\.|>)(?=\s)/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const SEARCH_WORD_RE = /[\p{L}\p{N}]+(?:[_\-./]+[\p{L}\p{N}]+)*/gu
// Trigram FTS index requires at least 3-character words.
const MIN_SEARCH_WORD = 3

export function sourceSearchNotice(params: {
  query: string
  eligible: boolean
  error: unknown
}): string | null {
  if (!params.eligible) return null
  if (params.error) {
    const message = params.error instanceof Error ? params.error.message : ''
    return message ? `Source search failed: ${message}` : 'Source search failed.'
  }
  const words = params.query.normalize('NFC').match(SEARCH_WORD_RE) ?? []
  if (words.length > 0 && words.every((word) => [...word].length < MIN_SEARCH_WORD)) {
    return `Source search needs words of at least ${MIN_SEARCH_WORD} characters.`
  }
  return null
}

function sourceAction(source: SourceDto): PaletteItemData {
  if (source.kind === 'book') {
    const title = source.book?.title || source.id
    const chapters = source.book?.chapters.length ?? source.files
    return {
      id: `act:book:${source.id}`,
      group: 'Actions',
      title: `Read ${title}`,
      subtitle: 'Book',
      meta: `${chapters} ${chapters === 1 ? 'chapter' : 'chapters'}`,
      icon: 'book',
      command: { type: 'book', bookId: source.id },
    }
  }
  if (source.kind === 'file') {
    const ref = source.file ? `${source.id}:${source.file.path}` : `${source.id}:`
    return {
      id: `act:browse:${source.id}`,
      group: 'Actions',
      title: `Open ${source.id}`,
      subtitle: source.file?.path || 'Uploaded file',
      icon: 'code',
      command: { type: 'ref', ref },
    }
  }
  return {
    id: `act:browse:${source.id}`,
    group: 'Actions',
    title: `Browse ${source.id} files`,
    subtitle: source.remote ? source.remote.url : source.rootPath,
    meta: `${source.files} files`,
    icon: 'browse',
    command: { type: 'ref', ref: `${source.id}:` },
  }
}

export function buildPaletteItems(params: {
  query: string
  searchHits: readonly SearchHitDto[]
  threads: readonly ThreadDto[]
  artifacts: readonly ArtifactSummaryDto[]
  podcasts?: readonly PodcastSummaryDto[]
  explorers?: readonly ExplorerSummaryDto[]
  sources: readonly SourceDto[]
  theme: ThemePreference
  hasPanel?: boolean
  studyPanel?: boolean
}): PaletteItemData[] {
  const {
    query,
    searchHits,
    threads,
    artifacts,
    podcasts = [],
    explorers = [],
    sources,
    theme,
    hasPanel = true,
    studyPanel = false,
  } = params
  const needle = query.trim().toLowerCase()
  const list: PaletteItemData[] = []

  for (const hit of searchHits) {
    const prose = MARKDOWN_PATH_RE.test(hit.ref.replace(/#L.*$/, ''))
    list.push({
      id: `hit:${hit.ref}`,
      group: 'Code & notes',
      title: shortRefLabel(hit.ref),
      snippet: prose ? plainMarkdownSnippet(hit.snippet) : hit.snippet,
      prose,
      meta: `${hit.sourceId} · ${hit.role}`,
      icon: 'code',
      command: { type: 'ref', ref: hit.ref },
    })
  }

  const matchedThreads = threads
    .filter((t) => matchesPaletteQuery(needle, t.title ?? 'Untitled'))
    .slice(0, needle ? 8 : 5)
  for (const thread of matchedThreads) {
    list.push({
      id: `thread:${thread.id}`,
      group: 'Chats',
      title: thread.title?.trim() || 'Untitled',
      meta: formatShortAge(thread.updatedAt),
      icon: 'thread',
      command: { type: 'thread', threadId: thread.id },
    })
  }

  const matchedArtifacts = artifacts
    .filter((a) => matchesPaletteQuery(needle, a.title, a.kind, describeScope(a.scope)))
    .slice(0, needle ? 8 : 4)
  for (const artifact of matchedArtifacts) {
    const scoreText =
      artifact.kind === 'quiz'
        ? artifact.attemptCount > 0
          ? formatScore(artifact.lastScore, artifact.itemCount)
          : 'new'
        : artifact.attemptCount > 0
          ? `knew ${formatScore(artifact.lastScore, artifact.itemCount)}`
          : `${artifact.itemCount} cards`
    list.push({
      id: `artifact:${artifact.id}`,
      group: 'Library',
      title: artifact.title,
      subtitle: describeScope(artifact.scope),
      meta: scoreText,
      icon: artifact.kind === 'quiz' ? 'quiz' : 'flashcards',
      command: { type: 'artifact', artifactId: artifact.id },
    })
  }

  const matchedPodcasts = podcasts
    .filter((p) => matchesPaletteQuery(needle, p.title, 'podcast', 'audio overview'))
    .slice(0, needle ? 6 : 2)
  for (const podcast of matchedPodcasts) {
    list.push({
      id: `podcast:${podcast.id}`,
      group: 'Library',
      title: podcast.title,
      subtitle: 'Audio overview',
      meta: podcast.status === 'ready' ? 'audio' : podcast.status,
      icon: 'podcast',
      command: { type: 'podcast', podcastId: podcast.id },
    })
  }

  const matchedExplorers = explorers
    .filter((e) => matchesPaletteQuery(needle, e.title, 'explorer', 'interactive'))
    .slice(0, needle ? 6 : 2)
  for (const explorer of matchedExplorers) {
    list.push({
      id: `explorer:${explorer.id}`,
      group: 'Library',
      title: explorer.title,
      subtitle: 'Interactive explorer',
      icon: 'explorer',
      command: { type: 'explorer', explorerId: explorer.id },
    })
  }

  const actions: PaletteItemData[] = [
    {
      id: 'act:new-chat',
      group: 'Actions',
      title: 'New chat',
      subtitle: 'Start a fresh chat',
      shortcut: 'Alt+N',
      icon: 'new-chat',
      command: { type: 'new-chat' },
    },
    {
      id: 'act:due',
      group: 'Actions',
      title: 'Daily review',
      subtitle: 'Due flashcards, recalls, key terms and reading plan',
      icon: 'due',
      command: { type: 'due' },
    },
    {
      id: 'act:quiz',
      group: 'Actions',
      title: 'Generate quiz',
      subtitle: 'Multiple-choice questions with citations',
      icon: 'quiz',
      command: { type: 'tool', kind: 'quiz' },
    },
    {
      id: 'act:cards',
      group: 'Actions',
      title: 'Generate flashcards',
      subtitle: 'Front/back recall deck with citations',
      icon: 'flashcards',
      command: { type: 'tool', kind: 'flashcards' },
    },
    ...sources.map(sourceAction),
    {
      id: 'act:add-source',
      group: 'Actions',
      title: 'Add source',
      subtitle: 'Upload files, import a PDF book, or link a folder/repository',
      icon: 'add-source',
      command: { type: 'add-source' },
    },
    {
      id: 'act:sources',
      group: 'Actions',
      title: 'Manage sources',
      subtitle: 'Add, remove, or re-index repositories',
      icon: 'sources',
      command: { type: 'sources' },
    },
    {
      id: 'act:sidebar',
      group: 'Actions',
      title: 'Toggle sidebar',
      shortcut: modKey('B'),
      icon: 'sidebar',
      command: { type: 'toggle-sidebar' },
    },
    ...(hasPanel
      ? [
          {
            id: 'act:panel',
            group: 'Actions' as const,
            title: studyPanel ? 'Toggle study panel' : 'Toggle Library',
            shortcut: modKey('\\'),
            icon: 'panel' as const,
            command: { type: 'toggle-panel' as const },
          },
        ]
      : []),
    {
      id: 'act:settings',
      group: 'Actions',
      title: 'Settings',
      subtitle: 'Theme, chat and default models',
      icon: 'settings',
      command: { type: 'settings' },
    },
    {
      id: 'act:home',
      group: 'Actions',
      title: 'All notebooks',
      subtitle: 'Switch to another notebook',
      icon: 'home',
      command: { type: 'home' },
    },
    {
      id: 'act:theme-light',
      group: 'Actions',
      title: 'Theme: Light',
      ...(theme === 'light' ? { meta: 'active' } : {}),
      icon: 'theme-light',
      command: { type: 'set-theme', theme: 'light' },
    },
    {
      id: 'act:theme-dark',
      group: 'Actions',
      title: 'Theme: Dark',
      ...(theme === 'dark' ? { meta: 'active' } : {}),
      icon: 'theme-dark',
      command: { type: 'set-theme', theme: 'dark' },
    },
    {
      id: 'act:theme-system',
      group: 'Actions',
      title: 'Theme: System',
      ...(theme === 'system' ? { meta: 'active' } : {}),
      icon: 'theme-system',
      command: { type: 'set-theme', theme: 'system' },
    },
    {
      id: 'act:shortcuts',
      group: 'Actions',
      title: 'Keyboard shortcuts',
      shortcut: '?',
      icon: 'shortcuts',
      command: { type: 'shortcuts' },
    },
  ]

  for (const action of actions) {
    if (matchesPaletteQuery(needle, action.title, action.subtitle)) {
      list.push(action)
    }
  }

  return list
}

export function groupPaletteItems(items: readonly PaletteItemData[]): PaletteGroupBucket[] {
  const groups: {
    label: PaletteGroup
    entries: { item: PaletteItemData; index: number }[]
  }[] = []
  items.forEach((item, index) => {
    const existing = groups.find((g) => g.label === item.group)
    if (existing) existing.entries.push({ item, index })
    else groups.push({ label: item.group, entries: [{ item, index }] })
  })
  return groups
}
