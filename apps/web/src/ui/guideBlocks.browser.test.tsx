import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../app/App.tsx'
import { createFakeApi, makeFile, makeMessage, makeSource, makeThread } from '../test/fakeApi.ts'

const SECTION = [
  '# Filesystem Structure',
  '',
  'Each group keeps its own inode table [p. 259](sysprog:src/io.c#L3-5).',
  'More in [the last part](#where-did-my-terabyte-go).',
  '',
  ':::callout[“A block group is a partition”]{kind=misconception}',
  'It is not.',
  ':::',
  '',
  '::interactive[Disk geometry 3D]{href="https://learn.example/ch06/disk-geometry/"}',
  '',
  '::::predict',
  'Which step takes longest?',
  '',
  ':::option[The transfer]',
  'It is the smallest part.',
  ':::',
  '',
  ':::option[The seek]{correct}',
  'About 9 ms of the 13.',
  ':::',
  '::::',
  '',
  '::::check',
  'How many blocks does one inode table take?',
  '',
  ':::answer',
  'It takes 512 blocks.',
  ':::',
  '::::',
  '',
  '## Where did my terabyte go?',
  '',
  'Overhead.',
].join('\n')

function install() {
  return createFakeApi({
    sources: [
      makeSource(),
      makeSource({ id: 'ch06-guide', kind: 'guide', git: null, files: 2, watching: false }),
    ],
    threads: [makeThread({ id: 't1', title: 'Guide chat' })],
    messagesByThread: {
      t1: [
        makeMessage({
          id: 1,
          threadId: 't1',
          role: 'assistant',
          content: 'Read `ch06-guide:04-groups.md` and compare `sysprog:notes/plain.md`.',
        }),
      ],
    },
    files: {
      'ch06-guide:04-groups.md': makeFile({
        ref: 'ch06-guide:04-groups.md',
        sourceId: 'ch06-guide',
        path: '04-groups.md',
        text: SECTION,
      }),
      'sysprog:notes/plain.md': makeFile({
        ref: 'sysprog:notes/plain.md',
        path: 'notes/plain.md',
        text: '::::check\nNot a guide, so no blocks.\n::::',
      }),
      'sysprog:src/io.c': makeFile(),
    },
  }).install()
}

describe('Guide blocks outside guides', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('leaves directive syntax alone in Markdown that is not a guide', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open sysprog:notes/plain.md' }).click()

    const file = screen.getByRole('region', { name: 'Open file' })
    await expect.element(file.getByText(/Not a guide, so no blocks/)).toBeVisible()
    await expect.element(file.getByText('Show answer')).not.toBeInTheDocument()
  })
})
