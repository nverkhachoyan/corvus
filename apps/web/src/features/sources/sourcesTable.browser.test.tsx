import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeSource } from '../../test/fakeApi.ts'

const SOURCES = [
  makeSource({
    id: 'sysprog',
    rootPath: '/home/someone/Projects/system-programming',
    files: 480,
    chunks: 3452,
    git: { branch: 'main', head: '40a0210ea9c1', uncommitted: 2, changes: [] },
  }),
  makeSource({
    id: 'system-programming-in-linux',
    kind: 'book',
    rootPath: '/data/books/system-programming-in-linux',
    files: 187,
    chunks: 1177,
    git: null,
    book: { title: 'System Programming In Linux', chapters: [] },
  }),
  makeSource({
    id: 'bash-builtins-ref',
    kind: 'file',
    rootPath: '/data/uploads/bash-builtins-ref',
    files: 1,
    chunks: 11,
    git: null,
    file: { path: 'Bash_Builtins_Ref.md', bytes: 4221 },
  }),
]

describe('Sources page table', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    window.location.hash = ''
  })

  it.each([1920, 1440, 1280, 1100, 900, 390])('never scrolls sideways at %ipx', async (width) => {
    await page.viewport(width, 900)
    const api = createFakeApi({ sources: SOURCES })
    restoreApi = api.install()
    window.location.hash = '#/n/default/sources'
    const screen = await render(<App />)
    await expect.element(screen.getByRole('button', { name: 'Remove sysprog' })).toBeVisible()

    const scroller = document.querySelector('.table-scroll')
    expect(scroller).not.toBeNull()
    if (scroller) expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth)
  })

  it('turns the agent’s edits off and on for a git source only', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({ sources: SOURCES })
    restoreApi = api.install()
    window.location.hash = '#/n/default/sources'
    const screen = await render(<App />)

    const toggle = screen.getByRole('switch', { name: 'Let the agent edit files in sysprog' })
    await expect.element(toggle).toBeChecked()
    await toggle.click()
    await expect.element(toggle).not.toBeChecked()
    expect(api.sources.find((s) => s.id === 'sysprog')?.editable).toBe(false)
    expect(
      screen.getByRole('switch', { name: /system-programming-in-linux|bash-builtins-ref/ }).query(),
    ).toBeNull()
  })

  it("marks a source's .corvus.yml, and says when it was ignored", async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      sources: [
        makeSource({
          id: 'study',
          manifest: {
            path: '.corvus.yml',
            ignore: ['build/**'],
            roles: [{ glob: 'notes/**', role: 'progress' }],
            error: null,
          },
        }),
        makeSource({
          id: 'broken',
          manifest: {
            path: '.corvus.yml',
            ignore: [],
            roles: [],
            error: '.corvus.yml was ignored: unknown role "textbook"',
          },
        }),
      ],
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/sources'
    const screen = await render(<App />)

    const used = screen.getByTitle('.corvus.yml adds 2 rules to this source')
    await expect.element(used).toHaveTextContent('.corvus.yml')
    await expect
      .element(screen.getByTitle(/unknown role "textbook"/))
      .toHaveTextContent('.corvus.yml ignored')
  })

  it('pulls a cloned repository now and says what came in', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      sources: [
        makeSource({
          id: 'ostep',
          rootPath: '/data/repos/ostep',
          editable: false,
          remote: {
            url: 'https://github.com/someone/ostep.git',
            pulledAt: '2026-11-28T10:00:00.000Z',
            error: 'fatal: Not possible to fast-forward, aborting.',
          },
        }),
      ],
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/sources'
    const screen = await render(<App />)

    await expect
      .element(screen.getByRole('cell', { name: 'Clone of https://github.com/someone/ostep.git' }))
      .toBeVisible()
    await expect.element(screen.getByText('pull failed')).toBeVisible()
    expect(
      screen.getByRole('switch', { name: 'Let the agent edit files in ostep' }).query(),
    ).toBeNull()

    await screen.getByRole('button', { name: 'Pull ostep now' }).click()
    await expect
      .element(screen.getByText('Pulled ostep to 2222222: +1 added, ~2 updated, -0 removed.'))
      .toBeVisible()
    expect(api.calls.some((c) => c.pathname === '/api/sources/ostep/pull')).toBe(true)
  })
})
