import type { ChatEvent } from '@corvus/shared/chat'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeMessage, makeThread } from '../../test/fakeApi.ts'

const EDIT_EVENTS: ChatEvent[] = [
  {
    type: 'tool_call',
    id: 'c1',
    name: 'mcp__corvus__edit_file',
    input: { ref: 'sysprog:src/io.c', old: 'n = 1;', new: 'n = 2;' },
  },
  {
    type: 'tool_result',
    id: 'c1',
    isError: false,
    output: 'edit e000000000001: edited sysprog:src/io.c#L2 (+1 −1)\nThe learner sees it.',
  },
  {
    type: 'tool_call',
    id: 'c2',
    name: 'mcp__corvus__edit_file',
    input: { ref: 'sysprog:src/io.c', old: 'm = 1;', new: 'm = 2;' },
  },
  {
    type: 'tool_result',
    id: 'c2',
    isError: false,
    output: 'edit e000000000002: edited sysprog:src/io.c#L3 (+1 −1)\nThe learner sees it.',
  },
]

function edit(id: string, before: string, after: string) {
  return {
    id,
    threadId: 't1',
    sourceId: 'sysprog',
    path: 'src/io.c',
    created: false,
    added: 1,
    removed: 1,
    createdAt: '2026-12-05T10:00:00.000Z',
    undoneAt: null,
    before,
    after,
  }
}

function install() {
  return createFakeApi({
    threads: [makeThread({ id: 't1', title: 'Fix the counter' })],
    messagesByThread: {
      t1: [
        makeMessage({ id: 1, threadId: 't1', role: 'user', content: 'Fix both counters' }),
        makeMessage({
          id: 2,
          threadId: 't1',
          role: 'assistant',
          content: 'Changed both to 2.',
          events: EDIT_EVENTS,
        }),
      ],
    },
    sourceEdits: [
      edit('e000000000001', 'int x;\nn = 1;\nm = 1;\n', 'int x;\nn = 2;\nm = 1;\n'),
      edit('e000000000002', 'int x;\nn = 2;\nm = 1;\n', 'int x;\nn = 2;\nm = 2;\n'),
    ],
  })
}

describe('Edited files', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('shows one row per file with its diff, and undoes its edits newest first', async () => {
    await page.viewport(390, 844)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    const list = screen.getByRole('list', { name: 'Files the agent edited' })
    await expect.element(list.getByText('Edited')).toBeVisible()
    await expect.element(list.getByText('+2')).toBeVisible()

    await list.getByRole('button', { name: 'Diff' }).click()
    await expect.element(list.getByText('n = 1;', { exact: false })).toBeVisible()
    await expect.element(list.getByText('m = 2;', { exact: false })).toBeVisible()

    await list.getByRole('button', { name: 'Undo the edits to sysprog:src/io.c' }).click()
    await expect.element(list.getByText('Undone')).toBeVisible()
    const undos = api.calls.filter((c) => c.pathname.endsWith('/undo')).map((c) => c.pathname)
    expect(undos).toEqual([
      '/api/source-edits/e000000000002/undo',
      '/api/source-edits/e000000000001/undo',
    ])
  })
})
