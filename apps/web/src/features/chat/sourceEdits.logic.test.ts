import type { ChatEvent } from '@corvus/shared/chat'
import type { SourceEditDto } from '@corvus/shared/sources'
import { describe, expect, it } from 'vitest'
import { editsByFile, groupVerb, idsToUndo, reportedEdits } from './sourceEdits.logic.ts'

function call(id: string, name: string): ChatEvent {
  return { type: 'tool_call', id, name, input: {} }
}

function result(id: string, output: string, isError = false): ChatEvent {
  return { type: 'tool_result', id, output, isError }
}

const NOTE = '\nThe learner sees it under your answer with a diff and Undo.'

const events: ChatEvent[] = [
  call('1', 'mcp__corvus__edit_file'),
  result('1', `edit e111111111111: edited sys:src/main.c#L4-6 (+3 −1)${NOTE}`),
  call('2', 'mcp__corvus__write_file'),
  result('2', `edit e222222222222: created sys:notes/file #1.md#L1-2 (+2 −0)${NOTE}`),
  call('3', 'mcp__corvus__edit_file'),
  result('3', `edit e333333333333: edited sys:src/main.c#L9 (+1 −1, 2 places)${NOTE}`),
  call('4', 'mcp__corvus__edit_file'),
  result('4', 'Not edited (sys:src/main.c): old was not found', true),
  call('5', 'mcp__corvus__read'),
  result('5', 'edit e444444444444: edited sys:x.c (+1 −1)'),
]

describe('source edits in an answer', () => {
  it('reads the edits from edit_file and write_file results', () => {
    expect(reportedEdits(events)).toEqual([
      {
        id: 'e111111111111',
        action: 'edited',
        file: 'sys:src/main.c',
        ref: 'sys:src/main.c#L4-6',
        added: 3,
        removed: 1,
      },
      {
        id: 'e222222222222',
        action: 'created',
        file: 'sys:notes/file #1.md',
        ref: 'sys:notes/file #1.md#L1-2',
        added: 2,
        removed: 0,
      },
      {
        id: 'e333333333333',
        action: 'edited',
        file: 'sys:src/main.c',
        ref: 'sys:src/main.c#L9',
        added: 1,
        removed: 1,
      },
    ])
  })

  it('groups them by file and undoes newest first, skipping undone ones', () => {
    const [main, note] = editsByFile(reportedEdits(events))
    expect(main).toMatchObject({
      file: 'sys:src/main.c',
      ref: 'sys:src/main.c',
      added: 4,
      removed: 2,
    })
    expect(note && groupVerb(note)).toBe('Created')
    expect(main && groupVerb(main)).toBe('Edited')
    const known = [{ id: 'e333333333333', undoneAt: '2026-12-05T00:00:00Z' } as SourceEditDto]
    expect(main && idsToUndo(main, undefined)).toEqual(['e333333333333', 'e111111111111'])
    expect(main && idsToUndo(main, known)).toEqual(['e111111111111'])
  })
})
