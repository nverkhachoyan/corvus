import type { ArtifactSummaryDto } from '@corvus/shared/artifacts'
import type { ThreadDto } from '@corvus/shared/chat'
import type { SearchHitDto, SourceDto } from '@corvus/shared/sources'
import { describe, expect, it } from 'vitest'
import {
  buildPaletteItems,
  groupPaletteItems,
  matchesPaletteQuery,
  plainMarkdownSnippet,
  sourceSearchNotice,
  splitSnippetParts,
} from './paletteItems.logic.ts'

function makeThread(i: number, title: string | null = `Thread ${i}`): ThreadDto {
  return {
    id: `t-${i}`,
    notebookId: 'default',
    title,
    provider: 'claude',
    model: 'default',
    effort: 'default',
    fastMode: false,
    running: false,
    createdAt: '2026-04-12T10:00:00.000Z',
    updatedAt: '2026-04-12T10:00:00.000Z',
  }
}

function makeArtifact(
  i: number,
  kind: 'quiz' | 'flashcards' = 'quiz',
  overrides: Partial<ArtifactSummaryDto> = {},
): ArtifactSummaryDto {
  return {
    id: `a-${i}`,
    kind,
    title: `Artifact ${i}`,
    scope: { refs: ['repo:src/main.c'] },
    notebookId: 'default',
    threadId: null,
    model: 'claude-opus-5-5',
    itemCount: 5,
    files: 1,
    attemptCount: 0,
    lastScore: null,
    staleFiles: 0,
    createdAt: '2026-04-12T10:00:00.000Z',
    ...overrides,
  }
}

const SOURCE: SourceDto = {
  id: 'repo',
  kind: 'git',
  rootPath: '/tmp/repo',
  roles: [],
  ignore: [],
  lastIndexedAt: '2026-04-12T10:00:00.000Z',
  files: 12,
  chunks: 40,
  git: null,
  file: null,
  book: null,
  manifest: null,
  watching: true,
  editable: true,
  remote: null,
}

describe('matchesPaletteQuery', () => {
  it('matches all whitespace-separated tokens case-insensitively across fields', () => {
    expect(matchesPaletteQuery('', 'anything')).toBe(true)
    expect(matchesPaletteQuery('dark theme', 'Theme: Dark')).toBe(true)
    expect(matchesPaletteQuery('quiz repo', 'Chapter 1', 'quiz', 'repo')).toBe(true)
    expect(matchesPaletteQuery('missing', 'Theme: Dark')).toBe(false)
    expect(matchesPaletteQuery('resume', 'Mon résumé')).toBe(true)
    expect(matchesPaletteQuery('CAFÉ', 'cafe notes')).toBe(true)
  })
})

describe('plainMarkdownSnippet', () => {
  it('drops headings, emphasis, list marks and link targets but keeps match markers', () => {
    expect(plainMarkdownSnippet('#### The «Superblock» A copy')).toBe('The «Superblock» A copy')
    expect(plainMarkdownSnippet('…**«Superblock»** which group.** Using')).toBe(
      '…«Superblock» which group. Using',
    )
    expect(plainMarkdownSnippet('…- A copy')).toBe('… A copy')
    expect(plainMarkdownSnippet('- see [the «docs»](a.md) and `x`')).toBe('see the «docs» and x')
  })
})

describe('splitSnippetParts', () => {
  it('splits guillemet-wrapped match segments and normalizes whitespace', () => {
    expect(splitSnippetParts('  hello   world  ')).toEqual([
      { text: 'hello world', highlight: false },
    ])
    expect(splitSnippetParts('const «foo» = «bar»()')).toEqual([
      { text: 'const ', highlight: false },
      { text: 'foo', highlight: true },
      { text: ' = ', highlight: false },
      { text: 'bar', highlight: true },
      { text: '()', highlight: false },
    ])
  })
})

describe('buildPaletteItems & groupPaletteItems', () => {
  it('caps threads at 5 and artifacts at 4 when query is empty, and marks the active theme', () => {
    const threads = Array.from({ length: 10 }, (_, i) => makeThread(i + 1))
    const artifacts = Array.from({ length: 6 }, (_, i) => makeArtifact(i + 1))

    const items = buildPaletteItems({
      query: '',
      searchHits: [],
      threads,
      artifacts,
      sources: [SOURCE],
      theme: 'dark',
    })

    const groups = groupPaletteItems(items)
    expect(groups.map((g) => g.label)).toEqual(['Chats', 'Library', 'Actions'])
    expect(groups[0]?.entries).toHaveLength(5)
    expect(groups[1]?.entries).toHaveLength(4)

    const darkTheme = items.find((i) => i.id === 'act:theme-dark')
    const lightTheme = items.find((i) => i.id === 'act:theme-light')
    expect(darkTheme?.meta).toBe('active')
    expect(lightTheme?.meta).toBeUndefined()
    expect(items.some((i) => i.id === 'act:browse:repo')).toBe(true)
  })

  it('orders Code & notes hits before Threads, Library, and Actions and expands limits when filtering', () => {
    const threads = Array.from({ length: 10 }, (_, i) => makeThread(i + 1, `Memory ${i + 1}`))
    const artifacts = Array.from({ length: 10 }, (_, i) =>
      makeArtifact(i + 1, i === 0 ? 'flashcards' : 'quiz', {
        title: `Memory deck ${i + 1}`,
        attemptCount: i === 1 ? 1 : 0,
        lastScore: i === 1 ? 0.8 : null,
      }),
    )
    const hit: SearchHitDto = {
      ref: 'repo:src/mem.c#L1-5',
      sourceId: 'repo',
      path: 'src/mem.c',
      startLine: 1,
      endLine: 5,
      heading: null,
      role: 'work',
      snippet: 'allocate «memory»',
      score: 1,
    }

    const items = buildPaletteItems({
      query: 'memory',
      searchHits: [hit],
      threads,
      artifacts,
      sources: [SOURCE],
      theme: 'system',
    })

    const groups = groupPaletteItems(items)
    expect(groups.map((g) => g.label)).toEqual(['Code & notes', 'Chats', 'Library'])
    expect(groups[0]?.entries[0]?.item.snippet).toBe('allocate «memory»')
    expect(groups[1]?.entries).toHaveLength(8)
    expect(groups[2]?.entries).toHaveLength(8)
    expect(groups[2]?.entries[0]?.item.meta).toBe('5 cards')
    expect(groups[2]?.entries[1]?.item.meta).toBe('4/5')
    expect(groups[2]?.entries[2]?.item.meta).toBe('new')
  })

  it('includes books, podcasts, explorers, hides internal paths, and puts shortcuts in shortcut', () => {
    const bookSource: SourceDto = {
      ...SOURCE,
      id: 'ostep',
      kind: 'book',
      rootPath: '/var/data/books/ostep',
      book: { title: 'Operating Systems', chapters: [{ id: 'ch01', title: 'Intro' }] },
    }
    const remoteSource: SourceDto = {
      ...SOURCE,
      id: 'linux',
      rootPath: '/var/data/remotes/linux',
      remote: { url: 'https://github.com/torvalds/linux', pulledAt: null, error: null },
    }

    const items = buildPaletteItems({
      query: '',
      searchHits: [],
      threads: [],
      artifacts: [],
      podcasts: [
        {
          id: 'pod-1',
          notebookId: 'default',
          threadId: null,
          title: 'Inodes Deep Dive',
          status: 'ready',
          stageDetail: 'Ready',
          progressDone: 2,
          progressTotal: 2,
          scope: {},
          options: {
            length: 'standard',
            speakers: [
              { speaker: 'Host1', name: 'Alex', voice: 'Kore' },
              { speaker: 'Host2', name: 'Sam', voice: 'Puck' },
            ],
          },
          durationSec: 200,
          bytes: 4096,
          model: 'sonnet',
          ttsModel: 'gemini-2.5-flash-preview-tts',
          error: null,
          files: 1,
          staleFiles: 0,
          createdAt: '2026-04-12T10:00:00.000Z',
          updatedAt: '2026-04-12T10:00:00.000Z',
          completedAt: '2026-04-12T10:00:00.000Z',
        },
      ],
      explorers: [
        {
          id: 'exp-1',
          title: 'Page Table Explorer',
          caption: 'Explore multi-level page tables.',
          cites: [],
          threadId: null,
          createdAt: '2026-04-12T10:00:00.000Z',
          pins: [],
        },
      ],
      sources: [bookSource, remoteSource],
      theme: 'system',
      hasPanel: false,
    })

    const bookAction = items.find((i) => i.id === 'act:book:ostep')
    expect(bookAction?.title).toBe('Read Operating Systems')
    expect(bookAction?.subtitle).toBe('Book')
    const remoteAction = items.find((i) => i.id === 'act:browse:linux')
    expect(remoteAction?.subtitle).toBe('https://github.com/torvalds/linux')
    expect(items.some((i) => i.id === 'podcast:pod-1')).toBe(true)
    expect(items.some((i) => i.id === 'explorer:exp-1')).toBe(true)
    expect(items.some((i) => i.id === 'act:panel')).toBe(false)
    expect(items.find((i) => i.id === 'act:sidebar')?.meta).toBeUndefined()
    expect(items.find((i) => i.id === 'act:sidebar')?.shortcut).toBeTruthy()
  })
})

describe('sourceSearchNotice', () => {
  it('reports a failed search with its message', () => {
    expect(
      sourceSearchNotice({ query: 'fox', eligible: true, error: new Error('Server error') }),
    ).toBe('Source search failed: Server error')
  })

  it('explains words too short to search', () => {
    expect(sourceSearchNotice({ query: 'fd io', eligible: true, error: null })).toBe(
      'Source search needs words of at least 3 characters.',
    )
    expect(sourceSearchNotice({ query: 'fd tool', eligible: true, error: null })).toBeNull()
  })

  it('stays quiet when search did not run', () => {
    expect(sourceSearchNotice({ query: 'fd', eligible: false, error: new Error('x') })).toBeNull()
  })
})
