import type { TagCountDto } from '@corvus/shared/books'
import type { NotebookFileDto } from '@corvus/shared/notebooks'
import type { SourceDto } from '@corvus/shared/sources'
import { describe, expect, it } from 'vitest'
import {
  notebookCapabilities,
  type PromptSlashCommand,
  SLASH_COMMANDS,
} from './composerCatalog.logic.ts'
import {
  buildMentionItems,
  buildSlashMenuItems,
  buildTagMenuItems,
  groupComposerMenuItems,
} from './composerMenu.logic.ts'
import { formatCommandPrompt, parseLeadingSlashCommand } from './composerPrompts.logic.ts'
import {
  detectComposerTrigger,
  isStandaloneTrigger,
  replaceTriggerText,
} from './composerTrigger.logic.ts'

const gitSource: SourceDto = {
  id: 'sysprog',
  kind: 'git',
  rootPath: '/repo/sysprog',
  roles: [],
  ignore: [],
  lastIndexedAt: '2026-11-28T10:00:00.000Z',
  files: 12,
  chunks: 40,
  git: {
    branch: 'main',
    head: '40a0210',
    uncommitted: 1,
    changes: [{ path: 'ch6/load_buf.c', status: ' M' }],
  },
  file: null,
  book: null,
  manifest: null,
  watching: true,
  editable: true,
  remote: null,
}

const bookSource: SourceDto = {
  id: 'tlpi',
  kind: 'book',
  rootPath: '/books/tlpi',
  roles: [],
  ignore: [],
  lastIndexedAt: '2026-11-28T10:00:00.000Z',
  files: 10,
  chunks: 80,
  git: null,
  file: null,
  book: {
    title: 'The Linux Programming Interface',
    chapters: [{ id: 'ch06', title: 'Processes' }],
  },
  manifest: null,
  watching: false,
  editable: false,
  remote: null,
}

const files: NotebookFileDto[] = [
  {
    ref: 'sysprog:ch6/load_buf.c',
    sourceId: 'sysprog',
    sourceKind: 'git',
    path: 'ch6/load_buf.c',
    title: null,
    detail: null,
  },
  {
    ref: 'sysprog:src/io.c',
    sourceId: 'sysprog',
    sourceKind: 'git',
    path: 'src/io.c',
    title: null,
    detail: null,
  },
  {
    ref: 'tlpi:ch06/09-the-statx-system-call.md',
    sourceId: 'tlpi',
    sourceKind: 'book',
    path: 'ch06/09-the-statx-system-call.md',
    title: 'The statx() System Call',
    detail: 'Ch. 6 · p. 281',
  },
]

const tags: TagCountDto[] = [
  { tag: 'confused', count: 3 },
  { tag: 'key', count: 5 },
]

describe('detectComposerTrigger', () => {
  it('detects slash commands only as the first non-whitespace token', () => {
    expect(detectComposerTrigger('/', 1)).toEqual({ kind: 'slash', query: '', start: 0, end: 1 })
    expect(detectComposerTrigger('  /qui', 6)).toEqual({
      kind: 'slash',
      query: 'qui',
      start: 2,
      end: 6,
    })
    expect(detectComposerTrigger('/quiz chapter 6', 15)).toBeNull()
    expect(detectComposerTrigger('Explain src/io.c', 16)).toBeNull()
    expect(detectComposerTrigger('Check /quiz', 11)).toBeNull()
  })

  it('detects @ mentions at start and mid-sentence, ignoring emails', () => {
    expect(detectComposerTrigger('@', 1)).toEqual({ kind: 'mention', query: '', start: 0, end: 1 })
    expect(detectComposerTrigger('Compare @ch6/load', 17)).toEqual({
      kind: 'mention',
      query: 'ch6/load',
      start: 8,
      end: 17,
    })
    expect(detectComposerTrigger('Look at (@io', 12)).toEqual({
      kind: 'mention',
      query: 'io',
      start: 9,
      end: 12,
    })
    expect(detectComposerTrigger('user@example.com', 16)).toBeNull()
  })

  it('detects # tags without triggering on Markdown headings', () => {
    expect(detectComposerTrigger('#conf', 5)).toEqual({
      kind: 'tag',
      query: 'conf',
      start: 0,
      end: 5,
    })
    expect(detectComposerTrigger('Quiz me on #key', 15)).toEqual({
      kind: 'tag',
      query: 'key',
      start: 11,
      end: 15,
    })
    expect(detectComposerTrigger('# Heading', 9)).toBeNull()
  })
})

describe('isStandaloneTrigger and replaceTriggerText', () => {
  it('distinguishes standalone triggers from mid-sentence triggers', () => {
    expect(isStandaloneTrigger('@load', 0, 5)).toBe(true)
    expect(isStandaloneTrigger('  @load  ', 2, 7)).toBe(true)
    expect(isStandaloneTrigger('Compare @load', 8, 13)).toBe(false)
    expect(isStandaloneTrigger('@load with io.c', 0, 5)).toBe(false)
  })

  it('replaces the trigger range and positions the caret after the insertion', () => {
    expect(
      replaceTriggerText('Compare @load with io.c', 8, 13, '`sysprog:ch6/load_buf.c` '),
    ).toEqual({
      text: 'Compare `sysprog:ch6/load_buf.c`  with io.c',
      cursor: 33,
    })
  })
})

describe('buildSlashMenuItems', () => {
  it('gates git, book, editable, and content commands by notebook capabilities', () => {
    const emptyCaps = notebookCapabilities([], false)
    const emptyNames = buildSlashMenuItems('', emptyCaps).map((i) => i.title)
    expect(emptyNames).toContain('/quiz')
    expect(emptyNames).toContain('/new')
    expect(emptyNames).not.toContain('/git')
    expect(emptyNames).not.toContain('/pin')
    expect(emptyNames).not.toContain('/edit')
    expect(emptyNames).not.toContain('/clear')

    const fullCaps = notebookCapabilities([gitSource, bookSource], true)
    const fullNames = buildSlashMenuItems('', fullCaps).map((i) => i.title)
    expect(fullNames).toContain('/git')
    expect(fullNames).toContain('/changes')
    expect(fullNames).toContain('/pin')
    expect(fullNames).toContain('/marks')
    expect(fullNames).toContain('/edit')
    expect(fullNames).toContain('/clear')
  })

  it('matches aliases like cards and viz', () => {
    const caps = notebookCapabilities([gitSource], false)
    expect(buildSlashMenuItems('cards', caps)[0]?.title).toBe('/flashcards')
    expect(buildSlashMenuItems('viz', caps)[0]?.title).toBe('/explorer')
  })
})

describe('parseLeadingSlashCommand and formatCommandPrompt', () => {
  const caps = notebookCapabilities([gitSource, bookSource], true)

  it('parses a typed slash command with arguments or aliases', () => {
    const parsed = parseLeadingSlashCommand('/quiz indirect blocks', caps)
    expect(parsed?.command.name).toBe('quiz')
    expect(parsed?.rest).toBe('indirect blocks')

    const alias = parseLeadingSlashCommand('/cards chapter 6', caps)
    expect(alias?.command.name).toBe('flashcards')
    expect(alias?.rest).toBe('chapter 6')

    expect(parseLeadingSlashCommand('/unknown foo', caps)).toBeNull()
  })

  it('formats natural prompts for commands with or without text and context', () => {
    const byName = (name: string): PromptSlashCommand => {
      const cmd = SLASH_COMMANDS.find((c) => c.name === name)
      if (cmd?.kind !== 'prompt') throw new Error(`Missing prompt command ${name}`)
      return cmd
    }
    expect(formatCommandPrompt(byName('quiz'), 'indirect blocks', false)).toBe(
      'Make a quiz on indirect blocks.',
    )
    expect(formatCommandPrompt(byName('quiz'), '', true)).toBe(
      'Make a quiz on the attached context.',
    )
    expect(formatCommandPrompt(byName('quiz'), '', false)).toBe("Make a quiz on this week's work.")
    expect(formatCommandPrompt(byName('git'), 'diff --stat', false)).toBe(
      'Run `git diff --stat` on my repository and explain the output.',
    )
    expect(formatCommandPrompt(byName('progress'), '', false)).toContain('Where am I?')
    expect(formatCommandPrompt(byName('weak'), '', false)).toContain(
      'What do I keep getting wrong in Review?',
    )
    expect(formatCommandPrompt(byName('weak'), 'chapter 6.', false)).toContain(
      'What do I keep getting wrong in Review on chapter 6?',
    )
  })
})

describe('buildMentionItems and buildTagMenuItems', () => {
  const caps = notebookCapabilities([gitSource, bookSource], false)

  it('lists files, book sections, sources, tags, and tools with uncommitted git files boosted', () => {
    const items = buildMentionItems({
      query: '',
      files,
      sources: [gitSource, bookSource],
      tags,
      caps,
    })
    const groups = groupComposerMenuItems(items).map((g) => g.label)
    expect(groups).toEqual(['Files', 'Book sections', 'Sources', 'Tags', 'Tools'])
    // Uncommitted load_buf.c should float ahead of io.c with its M marker.
    expect(items[0]?.title).toBe('load_buf.c')
    expect(items[0]?.meta).toBe('M')
  })

  it('supports category prefix filters like tools: and files:', () => {
    const toolsOnly = buildMentionItems({
      query: 'tools:expl',
      files,
      sources: [gitSource, bookSource],
      tags,
      caps,
    })
    expect(toolsOnly.length).toBeGreaterThanOrEqual(1)
    expect(toolsOnly.every((i) => i.group === 'Tools')).toBe(true)
    expect(toolsOnly[0]?.meta).toBe('render_explorer')

    const filesOnly = buildMentionItems({
      query: 'files:io',
      files,
      sources: [gitSource, bookSource],
      tags,
      caps,
    })
    expect(filesOnly.map((i) => i.title)).toEqual(['io.c'])
  })

  it('filters annotation tags for # trigger', () => {
    const items = buildTagMenuItems(tags, 'conf')
    expect(items).toHaveLength(1)
    expect(items[0]?.title).toBe('#confused')
    expect(items[0]?.subtitle).toBe('3 passages')
  })
})
