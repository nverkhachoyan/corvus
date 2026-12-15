import type { AnnotationDto, BookDto } from '@corvus/shared/books'
import type { TurnRequest } from '@corvus/shared/chat'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  makeFile,
  makeMessage,
  makeSource,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

describe('Chat composer commands and mentions', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('selects a slash command with keyboard navigation and sends a formatted prompt', async () => {
    await page.viewport(1440, 900)
    const sentBodies: TurnRequest[] = []
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Commands chat' })],
      messagesByThread: { t1: [] },
      onPostTurn: (_id, body) => {
        sentBodies.push(body)
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.click()
    await userEvent.type(input, '/qu')

    const listbox = screen.getByRole('listbox', { name: 'Slash commands' })
    await expect.element(listbox).toBeVisible()
    await expect.element(screen.getByRole('option', { name: /\/quiz/ })).toBeVisible()

    // Select `/quiz` with Enter: attaches the command chip without submitting yet.
    await userEvent.keyboard('{Enter}')
    await expect.element(listbox).not.toBeInTheDocument()
    await expect.element(screen.getByRole('button', { name: 'Remove /quiz command' })).toBeVisible()
    expect(sentBodies).toHaveLength(0)

    // Type a topic and press Enter to submit the formatted command prompt.
    await userEvent.type(input, 'indirect blocks{Enter}')
    expect(sentBodies).toHaveLength(1)
    expect(sentBodies[0]?.text).toBe('Make a quiz on indirect blocks.')
    expect(sentBodies[0]?.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)

    sse.send({
      type: 'user_message',
      message: makeMessage({
        id: 1,
        threadId: 't1',
        role: 'user',
        content: sentBodies[0]?.text ?? '',
      }),
    })
    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()
  })

  it('tags files, annotation tags, and tools via @ and renders chips in the sent message', async () => {
    await page.viewport(1440, 900)
    const sentBodies: TurnRequest[] = []
    const sse = createSseStream()
    const gitSource = makeSource({ id: 'sysprog', kind: 'git' })
    const bookSource = makeSource({
      id: 'tlpi',
      kind: 'book',
      git: null,
      editable: false,
      book: { title: 'TLPI', chapters: [{ id: 'ch06', title: 'Processes' }] },
    })
    const book: BookDto = {
      id: 'tlpi',
      title: 'TLPI',
      author: 'Kerrisk',
      fromPdf: false,
      chapters: [
        {
          id: 'ch06',
          title: 'Processes',
          block: 'b111111',
          pages: '113–120',
          front: 'ch06/00-front.md',
          sections: [
            {
              file: 'ch06/01-layout.md',
              slug: 'layout',
              title: 'Memory Layout',
              block: 'b222222',
              pages: '115',
              anchors: [],
            },
          ],
        },
      ],
    }
    const annotation: AnnotationDto = {
      id: 'a1',
      sourceId: 'tlpi',
      path: 'ch06/01-layout.md',
      block: 'b222222',
      quote: null,
      tags: ['confused'],
      note: '',
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
      stale: false,
    }
    const api = createFakeApi({
      sources: [gitSource, bookSource],
      books: { tlpi: book },
      files: {
        'sysprog:ch6/load_buf.c': makeFile({
          ref: 'sysprog:ch6/load_buf.c',
          sourceId: 'sysprog',
          path: 'ch6/load_buf.c',
          text: 'int load_buf(void) { return 0; }\n',
        }),
      },
      annotations: [annotation],
      threads: [makeThread({ id: 't1', title: 'Tagging chat' })],
      messagesByThread: { t1: [] },
      onPostTurn: (_id, body) => {
        sentBodies.push(body)
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })

    // Tag a file via typing `@load` in an empty composer -> attaches a removable chip.
    await input.click()
    await userEvent.type(input, '@load')
    const menu = screen.getByRole('listbox', { name: 'Tag files, sources, tags, and tools' })
    await expect.element(menu).toBeVisible()
    await expect.element(screen.getByRole('option', { name: /load_buf\.c/ })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByRole('button', { name: 'Remove load_buf.c' })).toBeVisible()

    // Click the `+` menu button, open the Tools submenu, and attach the Explorer tool.
    await screen.getByRole('button', { name: 'Add context, command, or tool' }).click()
    await screen.getByRole('menuitem', { name: 'Tools' }).click()
    await screen.getByRole('menuitem', { name: /Explorer/ }).click()
    await expect.element(screen.getByRole('button', { name: 'Remove Explorer' })).toBeVisible()

    // Tag an annotation tag with `#conf`.
    await userEvent.type(input, '#conf')
    await expect.element(screen.getByRole('listbox', { name: 'Annotation tags' })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByRole('button', { name: 'Remove #confused' })).toBeVisible()

    // Send a question with all three attached chips.
    await userEvent.type(input, 'Visualize the buffer logic{Enter}')
    expect(sentBodies).toHaveLength(1)
    expect(sentBodies[0]?.text).toBe(
      [
        'About `sysprog:ch6/load_buf.c` (load_buf.c):',
        '',
        'Using tool `render_explorer` (Explorer):',
        '',
        'Tagged `#confused`:',
        '',
        'Visualize the buffer logic',
      ].join('\n'),
    )

    // Sent user bubble renders the attached file RefChip, tool pill, and tag pill.
    await expect
      .element(screen.getByRole('button', { name: 'Open sysprog:ch6/load_buf.c' }))
      .toBeVisible()
    await expect.element(screen.getByText('Explorer')).toBeVisible()
    await expect.element(screen.getByText('confused')).toBeVisible()
    await expect.element(screen.getByText('Visualize the buffer logic')).toBeVisible()

    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()
  })

  it('inserts @ mentions inline mid-sentence and renders them as clickable RefChips', async () => {
    await page.viewport(1440, 900)
    const sentBodies: TurnRequest[] = []
    const sse = createSseStream()
    const api = createFakeApi({
      files: {
        'sysprog:ch6/load_buf.c': makeFile({
          ref: 'sysprog:ch6/load_buf.c',
          sourceId: 'sysprog',
          path: 'ch6/load_buf.c',
          text: 'int load_buf(void) { return 0; }\n',
        }),
      },
      threads: [makeThread({ id: 't1', title: 'Inline mention' })],
      messagesByThread: { t1: [] },
      onPostTurn: (_id, body) => {
        sentBodies.push(body)
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.click()
    await userEvent.type(input, 'Explain @load')
    await expect.element(screen.getByRole('option', { name: /load_buf\.c/ })).toBeVisible()
    await userEvent.keyboard('{Tab}')
    await userEvent.type(input, 'error handling{Enter}')

    expect(sentBodies).toHaveLength(1)
    expect(sentBodies[0]?.text).toBe('Explain `sysprog:ch6/load_buf.c` error handling')
    await expect
      .element(screen.getByRole('button', { name: 'Open sysprog:ch6/load_buf.c' }))
      .toBeVisible()

    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()
  })

  it('dismisses the menu on Escape and executes local /sources command', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Local commands' })],
      messagesByThread: { t1: [] },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.click()
    await userEvent.type(input, '/mod')
    const listbox = screen.getByRole('listbox', { name: 'Slash commands' })
    await expect.element(listbox).toBeVisible()

    // Escape closes the menu without erasing text.
    await userEvent.keyboard('{Escape}')
    await expect.element(listbox).not.toBeInTheDocument()

    // Clicking the `+` button opens the menu; picking Commands -> `/sources` navigates to Sources.
    await input.fill('')
    await screen.getByRole('button', { name: 'Add context, command, or tool' }).click()
    await screen.getByRole('menuitem', { name: 'Commands' }).click()
    await screen.getByRole('menuitem', { name: /\/sources/ }).click()
    await expect.element(screen.getByRole('heading', { name: 'Sources', level: 1 })).toBeVisible()
  })

  it('renders scrollable submenus with live search inside the + Files flyout', async () => {
    await page.viewport(1440, 900)
    const manyFiles = Array.from({ length: 24 }, (_, i) => {
      const name = `module_${String(i + 1).padStart(2, '0')}.c`
      return {
        ref: `sysprog:src/${name}`,
        sourceId: 'sysprog',
        sourceKind: 'git' as const,
        path: `src/${name}`,
        title: null,
        detail: null,
      }
    })
    const api = createFakeApi({
      notebookFiles: manyFiles,
      threads: [makeThread({ id: 't1', title: 'Many files' })],
      messagesByThread: { t1: [] },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Add context, command, or tool' }).click()
    await screen.getByRole('menuitem', { name: 'Files' }).click()

    const search = screen.getByRole('textbox', { name: 'Search files' })
    await expect.element(search).toBeVisible()
    await expect.element(screen.getByRole('menuitem', { name: /module_01\.c/ })).toBeVisible()

    // The submenu scroll container stays bounded and scrollable when listing many files.
    const scroller = document.querySelector<HTMLElement>('.cpm-sub-scroll')
    expect(scroller).not.toBeNull()
    expect(scroller?.scrollHeight ?? 0).toBeGreaterThan(scroller?.clientHeight ?? 0)

    // Typing inside the submenu search filters down to the requested file without closing.
    await search.click()
    await userEvent.type(search, 'module_24')
    await expect.element(screen.getByRole('menuitem', { name: /module_24\.c/ })).toBeVisible()
    await screen.getByRole('menuitem', { name: /module_24\.c/ }).click()
    await expect.element(screen.getByRole('button', { name: 'Remove module_24.c' })).toBeVisible()
  })
})
