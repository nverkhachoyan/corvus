import { describe, expect, it, vi } from 'vitest'
import {
  answerCardPropsEqual,
  createRowHandlers,
  type RowActions,
  type TurnEnd,
} from './answerCard.logic.ts'
import type { AnswerVersions } from './MessageActions.tsx'

type Props = {
  text: string
  events: readonly unknown[]
  terminal: TurnEnd | null
  versions?: AnswerVersions | null
  streaming: boolean
}

const onSelect = () => {}
const base: Props = {
  text: 'An answer.',
  events: [],
  terminal: null,
  versions: null,
  streaming: false,
}

describe('answerCardPropsEqual', () => {
  it('treats rebuilt but equal endings and version pagers as unchanged', () => {
    const prev: Props = {
      ...base,
      terminal: { status: 'failed', error: 'boom' },
      versions: { index: 0, count: 2, onSelect },
    }
    const next: Props = {
      ...base,
      terminal: { status: 'failed', error: 'boom' },
      versions: { index: 0, count: 2, onSelect },
    }
    expect(answerCardPropsEqual(prev, next)).toBe(true)
  })

  it('sees a changed ending, version, or any other prop', () => {
    const failed: Props = { ...base, terminal: { status: 'failed', error: 'boom' } }
    expect(
      answerCardPropsEqual(failed, { ...base, terminal: { status: 'failed', error: 'other' } }),
    ).toBe(false)
    expect(
      answerCardPropsEqual(failed, { ...base, terminal: { status: 'interrupted', error: 'boom' } }),
    ).toBe(false)
    expect(answerCardPropsEqual(failed, base)).toBe(false)

    const first: Props = { ...base, versions: { index: 0, count: 2, onSelect } }
    expect(
      answerCardPropsEqual(first, { ...base, versions: { index: 1, count: 2, onSelect } }),
    ).toBe(false)
    expect(
      answerCardPropsEqual(first, { ...base, versions: { index: 0, count: 3, onSelect } }),
    ).toBe(false)
    expect(
      answerCardPropsEqual(first, {
        ...base,
        versions: { index: 0, count: 2, onSelect: () => {} },
      }),
    ).toBe(false)
    expect(answerCardPropsEqual(first, base)).toBe(false)

    expect(answerCardPropsEqual(base, { ...base, streaming: true })).toBe(false)
    expect(answerCardPropsEqual(base, { ...base, text: 'An answer. More' })).toBe(false)
    expect(answerCardPropsEqual(base, { ...base, events: [] })).toBe(false)
  })

  it('treats a missing versions prop like null', () => {
    expect(answerCardPropsEqual(base, { ...base, versions: undefined })).toBe(true)
  })
})

describe('createRowHandlers', () => {
  it('returns the same handlers for a row every time', () => {
    const handlersFor = createRowHandlers(() => ({
      regenerate: () => {},
      retry: () => {},
      pick: () => {},
    }))
    expect(handlersFor('a')).toBe(handlersFor('a'))
    expect(handlersFor('a')).not.toBe(handlersFor('b'))
  })

  it('calls the actions current at call time, with the row key', () => {
    const first: RowActions = { regenerate: vi.fn(), retry: vi.fn(), pick: vi.fn() }
    let current = first
    const row = createRowHandlers(() => current)('row-1')

    row.regenerate('Why inodes?')
    expect(first.regenerate).toHaveBeenCalledWith('row-1', 'Why inodes?')

    const second: RowActions = { regenerate: vi.fn(), retry: vi.fn(), pick: vi.fn() }
    current = second
    row.retry()
    row.pick(1)
    expect(second.retry).toHaveBeenCalledWith('row-1')
    expect(second.pick).toHaveBeenCalledWith('row-1', 1)
    expect(first.retry).not.toHaveBeenCalled()
  })
})
