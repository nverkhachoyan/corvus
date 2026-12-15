import { describe, expect, it } from 'vitest'
import { describeToolCall, toolCallsSummary, toolName } from './toolCalls.logic.ts'

describe('toolName', () => {
  it('drops the harness prefix', () => {
    expect(toolName('mcp__corvus__read')).toBe('read')
    expect(toolName('corvus__search')).toBe('search')
    expect(toolName('search_tool')).toBe('search_tool')
  })
})

describe('describeToolCall', () => {
  it('reads a ref as its target', () => {
    const d = describeToolCall('read', { ref: 'book:ch06/09-x.md#ba3c718' }, '89 │ text', false)
    expect(d).toMatchObject({
      verb: 'Read',
      target: { kind: 'ref', ref: 'book:ch06/09-x.md#ba3c718' },
    })
  })

  it('counts search hits from the result', () => {
    const output = [
      'book:ch06/01-disks.md#L18-73  [reference]  Disks > Geometry',
      '  …«cylinder» for a five-«platter» disk…',
      '',
      'book:ch06/03-fs.md#L162-196  [reference]  Filesystem Structure',
      '  …seeking…',
    ].join('\n')
    const d = describeToolCall('mcp__corvus__search', { query: 'disk seek' }, output, false)
    expect(d).toMatchObject({
      verb: 'Searched',
      target: { kind: 'text', text: '“disk seek”' },
      detail: '2 hits',
    })
    expect(describeToolCall('search', { query: 'x' }, 'No results for "x".', false).detail).toBe(
      'no hits',
    )
    expect(describeToolCall('search', { query: 'x' }, 'odd output', false).detail).toBeNull()
    expect(describeToolCall('search', { query: 'x' }, null, false).detail).toBeNull()
  })

  it('reads saved counts and hides the result unless it failed', () => {
    const quiz = describeToolCall(
      'save_quiz',
      { title: 'Chapter 6' },
      'Saved quiz "Chapter 6" with 8 questions (id c29).',
      false,
    )
    expect(quiz).toMatchObject({ verb: 'Saved a quiz', detail: '8 questions', showOutput: false })
    const cards = describeToolCall('save_flashcards', { title: 'x' }, 'with 1 cards', false)
    expect(cards.detail).toBe('1 card')
    const regenQuiz = describeToolCall(
      'save_quiz',
      { title: 'Chapter 6', replaces: '0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b' },
      'Updated quiz "Chapter 6" with 5 questions (id 0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b).',
      false,
    )
    expect(regenQuiz).toMatchObject({ verb: 'Regenerated quiz', detail: '5 questions' })
    const regenCards = describeToolCall(
      'save_flashcards',
      { title: 'Cards', replaces: '0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b' },
      'Updated flashcard deck "Cards" with 10 cards (id 0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b).',
      false,
    )
    expect(regenCards).toMatchObject({ verb: 'Regenerated flashcards', detail: '10 cards' })
    expect(
      describeToolCall('save_quiz', { title: 'x' }, 'Rejected: bad ref', true).showOutput,
    ).toBe(true)
  })

  it('counts marks and names the tag', () => {
    const d = describeToolCall(
      'list_annotations',
      { tag: 'confused' },
      '- book:ch06/a.md#b111111 (Ch 6)\n  note: hm\n- book:ch06/b.md#b222222',
      false,
    )
    expect(d).toMatchObject({
      verb: 'Looked up your marks tagged',
      target: { kind: 'text', text: 'confused' },
      detail: '2 marks',
    })
  })

  it('names the explorer it looked at and flags one with no saved state', () => {
    const id = '0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
    const head = `Explorer "Launch angle" (id ${id}), made 2026-12-14 in this chat.\nRendered cleanly.`
    expect(
      describeToolCall('mcp__corvus__read_explorer', { id }, `${head}\nNo saved state: x`, false),
    ).toMatchObject({
      kind: 'read',
      verb: 'Looked at the explorer',
      target: { kind: 'text', text: '“Launch angle”' },
      detail: 'no saved state',
      showOutput: false,
    })
    expect(
      describeToolCall('read_explorer', { id }, `${head}\nThe learner's saved state`, false).detail,
    ).toBeNull()
    expect(describeToolCall('read_explorer', { id }, 'There is no explorer', true)).toMatchObject({
      target: null,
      showOutput: true,
    })
  })

  it('describes a reworked flashcard with its deck and card', () => {
    const out = 'Reworked card 4 of "Inodes" (id 0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b). Kept.'
    expect(
      describeToolCall('mcp__corvus__rework_flashcard', { card: 4 }, out, false),
    ).toMatchObject({
      kind: 'cards',
      verb: 'Reworked a flashcard',
      target: { kind: 'text', text: '“Inodes”' },
      detail: 'card 4',
      showOutput: false,
    })
    expect(describeToolCall('rework_flashcard', { card: 4 }, 'Not saved', true)).toMatchObject({
      verb: 'Tried to rework a flashcard',
      target: null,
      showOutput: true,
    })
  })

  it('describes cards added to a book deck', () => {
    const id = '0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
    const args = { book: 'bk', cards: [] }
    expect(
      describeToolCall(
        'mcp__corvus__add_flashcards',
        args,
        `Started the deck "OSTEP: my cards" (id ${id}) with 1 card. They are new.`,
        false,
      ),
    ).toMatchObject({
      kind: 'cards',
      verb: 'Added a flashcard',
      target: { kind: 'text', text: '“OSTEP: my cards”' },
      detail: null,
    })
    expect(
      describeToolCall(
        'add_flashcards',
        args,
        `Added 3 cards to "OSTEP: my cards" (id ${id}), now 9 cards.`,
        false,
      ),
    ).toMatchObject({ verb: 'Added flashcards', detail: '3 cards' })
    expect(
      describeToolCall(
        'add_flashcards',
        args,
        `Added 0 cards to "OSTEP: my cards" (id ${id}). Skipped 1 card.`,
        false,
      ),
    ).toMatchObject({ verb: 'Already had these flashcards', detail: null })
    expect(describeToolCall('add_flashcards', args, 'Not saved', true)).toMatchObject({
      verb: 'Tried to add flashcards',
      target: null,
      showOutput: true,
    })
  })

  it('describes a recorded recall with its verdict', () => {
    const args = { section: 'bk:ch06/01-disks.md', outcome: 'partial', peeked: false }
    expect(describeToolCall('mcp__corvus__record_recall', args, 'Recorded', false)).toMatchObject({
      kind: 'contents',
      verb: 'Noted your recall',
      target: { kind: 'text', text: 'partial' },
      showOutput: false,
    })
    expect(describeToolCall('record_recall', args, 'Not recorded', true)).toMatchObject({
      verb: 'Tried to note your recall',
      showOutput: true,
    })
  })

  it('describes saved warm-up questions with their count', () => {
    const args = { section: 'bk:ch06/01-disks.md', questions: ['Why?', 'How?', 'What?'] }
    expect(describeToolCall('mcp__corvus__record_warmup', args, 'Saved', false)).toMatchObject({
      kind: 'contents',
      verb: 'Saved warm-up questions',
      target: { kind: 'text', text: '3 for the Reader' },
      showOutput: false,
    })
    expect(describeToolCall('record_warmup', {}, 'Not recorded', true)).toMatchObject({
      verb: 'Tried to save warm-up questions',
      target: null,
      showOutput: true,
    })
  })

  it('describes setting and removing a reading plan', () => {
    const args = { source: 'bk', finish_by: '2027-01-20' }
    expect(describeToolCall('mcp__corvus__set_reading_plan', args, 'Set.', false)).toMatchObject({
      kind: 'contents',
      verb: 'Set a reading plan',
      target: { kind: 'text', text: 'finish by 2027-01-20' },
    })
    expect(describeToolCall('set_reading_plan', { source: 'bk' }, 'Removed', false)).toMatchObject({
      verb: 'Removed the reading plan',
      target: null,
    })
    expect(describeToolCall('set_reading_plan', args, 'Not set', true)).toMatchObject({
      verb: 'Tried to set a reading plan',
      showOutput: true,
    })
  })

  it('describes git tool calls with command, source, and trimmed args', () => {
    const diff = describeToolCall(
      'mcp__corvus__git',
      { source: 'sysprog', command: 'diff', args: ['HEAD~1', '--stat'] },
      ' a.c | 2 +-',
      false,
    )
    expect(diff).toMatchObject({
      kind: 'git',
      verb: 'Ran git diff',
      target: { kind: 'text', text: 'in sysprog' },
      detail: 'HEAD~1 --stat',
      showOutput: true,
    })

    const status = describeToolCall('git', { source: 'sysprog', command: 'status' }, '', false)
    expect(status).toMatchObject({
      kind: 'git',
      verb: 'Ran git status',
      target: { kind: 'text', text: 'in sysprog' },
      detail: null,
    })
  })

  it('falls back to the name and parameters for tools Corvus does not know', () => {
    expect(describeToolCall('search_tool', { query: 'corvus' }, '{}', false)).toMatchObject({
      kind: 'other',
      verb: 'search tool',
      showInput: true,
    })
    expect(describeToolCall('ping', {}, 'ok', false).showInput).toBe(false)
  })
})

describe('toolCallsSummary', () => {
  it('counts reads and searches in first-use order', () => {
    expect(toolCallsSummary(['search', 'read', 'read', 'search', 'read'])).toBe(
      'Searched 2 · read 3',
    )
  })

  it('names one-off actions and lumps unknown tools at the end', () => {
    expect(toolCallsSummary(['other', 'read', 'quiz'])).toBe('Read 1 · saved a quiz · 1 other tool')
    expect(toolCallsSummary(['explorer', 'explorer'])).toBe('Built explorers')
  })

  it('folds a long list', () => {
    expect(toolCallsSummary(['read', 'search', 'list', 'sources', 'marks'])).toBe(
      'Read 1 · searched 1 · listed 1 · 2 more',
    )
  })
})
