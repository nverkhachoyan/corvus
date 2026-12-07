import type { ChatEvent } from '@corvus/shared/chat'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  makeMessage,
  makeNotebook,
  makeStudyLogEntry,
  makeThread,
} from '../../test/fakeApi.ts'

const CREATED = makeStudyLogEntry({
  id: 'a1b2c3d4',
  title: 'Thinks read() always fills the buffer',
})
const RESOLVED = makeStudyLogEntry({
  id: '0000beef',
  title: 'Confuses st_ino with the descriptor',
  status: 'resolved',
  resolvedAt: '2026-12-02T10:01:00.000Z',
  history: [
    { at: '2026-12-01T10:00:00.000Z', status: 'open' },
    {
      at: '2026-12-02T10:01:00.000Z',
      status: 'resolved',
      note: 'Saw two fds share one inode',
      prev: {
        title: 'Confuses st_ino with the descriptor',
        body: 'Short reads are normal on pipes.',
        status: 'open',
        sourceId: 'sysprog',
        chapter: 'ch05',
        exercise: null,
        refs: ['sysprog:src/io.c#L3-5'],
        resolvedAt: null,
      },
    },
  ],
  updatedAt: '2026-12-02T10:01:00.000Z',
})

const LOG_EVENTS: ChatEvent[] = [
  { type: 'tool_call', id: 'l1', name: 'mcp__corvus__log_study', input: { entries: [] } },
  {
    type: 'tool_result',
    id: 'l1',
    isError: false,
    output:
      `created ${CREATED.id} misconception: ${CREATED.title}\n` +
      `resolved ${RESOLVED.id} misconception: ${RESOLVED.title}\n` +
      "The learner sees these under your answer; don't repeat them in prose.",
  },
]

function install(overrides: Parameters<typeof createFakeApi>[0] = {}) {
  return createFakeApi({
    threads: [makeThread({ id: 't1', title: 'Short reads' })],
    messagesByThread: {
      t1: [
        makeMessage({ id: 1, threadId: 't1', role: 'user', content: 'Why did read() return 3?' }),
        makeMessage({
          id: 2,
          threadId: 't1',
          role: 'assistant',
          content: 'Pipes return what is there.',
          events: LOG_EVENTS,
        }),
      ],
    },
    studyLog: [CREATED, RESOLVED],
    ...overrides,
  })
}

describe('Study log', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('shows chips under the answer that undo a create and revert an update', async () => {
    await page.viewport(1440, 900)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    const chips = screen.getByRole('list', { name: 'Saved to the study log' })
    await expect.element(chips.getByText('Logged')).toBeVisible()
    await expect.element(chips.getByText('Resolved')).toBeVisible()

    await chips.getByRole('button', { name: `Undo "${CREATED.title}"` }).click()
    await expect.element(chips.getByText('Undone')).toBeVisible()
    expect(api.studyLog.map((e) => e.id)).toEqual([RESOLVED.id])
    expect(api.calls.some((c) => c.method === 'DELETE' && c.pathname.endsWith(CREATED.id))).toBe(
      true,
    )

    await chips.getByRole('button', { name: `Undo "${RESOLVED.title}"` }).click()
    await expect.poll(() => api.studyLog[0]?.status).toBe('open')
    expect(api.calls.some((c) => c.pathname.endsWith(`${RESOLVED.id}/undo`))).toBe(true)
  })

  it('opens an entry from its chip in the Study log tab to edit', async () => {
    await page.viewport(1440, 900)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    await screen
      .getByRole('list', { name: 'Saved to the study log' })
      .getByRole('button', { name: `Edit "${RESOLVED.title}"` })
      .click()
    await expect
      .element(screen.getByRole('tab', { name: 'Study log' }))
      .toHaveAttribute('aria-selected', 'true')
    const form = screen.getByRole('form', { name: `Edit "${RESOLVED.title}"` })
    await form.getByRole('textbox', { name: 'Title' }).fill('Mixes up st_ino and fds')
    await form.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(screen.getByText('Mixes up st_ino and fds')).toBeVisible()
    expect(api.studyLog.find((e) => e.id === RESOLVED.id)?.title).toBe('Mixes up st_ino and fds')
  })

  it('adds, filters, toggles and deletes entries in the panel', async () => {
    await page.viewport(1440, 900)
    const api = install({ messagesByThread: { t1: [] } })
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    await screen.getByRole('tab', { name: 'Study log' }).click()
    const panel = screen.getByRole('complementary', { name: 'Library' })
    await panel.getByRole('button', { name: 'Add an entry' }).click()
    const form = panel.getByRole('form', { name: 'New study log entry' })
    await form.getByRole('radio', { name: 'Exercise' }).click()
    await form.getByRole('button', { name: 'Add to study log' }).click()
    await expect.element(form.getByText('Give it a title.')).toBeVisible()
    await form.getByRole('textbox', { name: 'Title' }).fill('Ex 5.2: tee')
    await form.getByRole('textbox', { name: 'Exercise' }).fill('5.2')
    await form.getByRole('button', { name: 'Add to study log' }).click()
    const list = panel.getByRole('list', { name: 'Study log' })
    await expect.element(list.getByText('Ex 5.2: tee')).toBeVisible()
    expect(api.studyLog.at(-1)).toMatchObject({ kind: 'exercise', exercise: '5.2', status: 'todo' })

    await panel.getByRole('button', { name: /^Exercises/ }).click()
    await expect.element(list.getByText(CREATED.title)).not.toBeInTheDocument()
    await panel.getByRole('button', { name: /^All/ }).click()
    await panel.getByRole('searchbox', { name: 'Search the study log' }).fill('descriptor')
    await expect.element(list.getByText(RESOLVED.title)).toBeVisible()
    await expect.element(list.getByText(CREATED.title)).not.toBeInTheDocument()
    await panel.getByRole('searchbox', { name: 'Search the study log' }).fill('')

    await list.getByRole('button', { name: 'Open: mark resolved' }).click()
    await expect.poll(() => api.studyLog.find((e) => e.id === CREATED.id)?.status).toBe('resolved')

    await list.getByRole('button', { name: `Delete "${CREATED.title}"` }).click()
    await screen.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect.element(list.getByText(CREATED.title)).not.toBeInTheDocument()
    expect(api.studyLog.some((e) => e.id === CREATED.id)).toBe(false)
  })

  it('opens the Study log from its row on the notebook home', async () => {
    await page.viewport(1440, 900)
    const api = install({
      notebooks: [makeNotebook({ name: 'Systems programming', sources: 1 })],
      threads: [],
      messagesByThread: {},
      home: {
        rows: [
          {
            kind: 'studyLog',
            label: '2 open misconceptions · 1 exercise in progress',
            detail: `Latest: ${CREATED.title}`,
            misconceptions: 2,
            exercises: 1,
          },
        ],
        suggestions: ['Review my open misconceptions'],
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)

    await expect
      .element(screen.getByRole('button', { name: 'Review my open misconceptions' }))
      .toBeVisible()
    await screen
      .getByRole('button', { name: /2 open misconceptions · 1 exercise in progress/ })
      .click()
    await expect
      .element(screen.getByRole('tab', { name: 'Study log' }))
      .toHaveAttribute('aria-selected', 'true')
    await expect.element(screen.getByRole('list', { name: 'Study log' })).toBeVisible()
  })
})
