import type { GuideDto } from '@corvus/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeFile, makeMessage, makeSource, makeThread } from '../../test/fakeApi.ts'

const SECTION_ONE = [
  'Each group keeps its own inode table [p. 259](sysprog:src/io.c#L3-5).',
  'More in [the last part](#where-did-my-terabyte-go) and in [Performance](02-performance.md).',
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

const SECTION_TWO = ['Seeks dominate.', '', 'Contiguous reads win.', ''].join('\n')

const GUIDE: GuideDto = {
  id: 'ch06-guide',
  title: 'Chapter 6: Filesystems',
  summary: 'From platters to stat().',
  book: { ref: 'sysprog:src/io.c', pages: '247–310' },
  origin: { kind: 'imported', site: 'https://learn.example/ch06/' },
  sections: [
    {
      file: '01-structure.md',
      title: 'Filesystem Structure',
      description: 'How a partition becomes block groups.',
      pages: '253–257',
      status: 'reviewed',
      objectives: ['Explain why partitions have block groups.'],
      sources: [
        {
          id: 'ext4',
          short: 'ext4 docs',
          title: 'ext4 Data Structures',
          url: 'https://docs.example/ext4',
          by: 'Linux kernel documentation',
          usedFor: null,
        },
      ],
    },
    {
      file: '02-performance.md',
      title: 'Performance',
      description: null,
      pages: '257–259',
      status: 'draft',
      objectives: [],
      sources: [],
    },
  ],
}

function guideFile(file: string, text: string) {
  return makeFile({ ref: `ch06-guide:${file}`, sourceId: 'ch06-guide', path: file, text })
}

function install() {
  return createFakeApi({
    sources: [
      makeSource(),
      makeSource({
        id: 'ch06-guide',
        kind: 'guide',
        git: null,
        files: 3,
        watching: false,
        guide: { title: GUIDE.title, sections: 2 },
        book: null,
      }),
    ],
    threads: [makeThread({ id: 't1', title: 'Guide chat' })],
    messagesByThread: {
      t1: [
        makeMessage({
          id: 1,
          threadId: 't1',
          role: 'assistant',
          content: 'Seeks are covered in `ch06-guide:02-performance.md#L3`.',
        }),
      ],
    },
    guides: { 'ch06-guide': GUIDE },
    files: {
      'ch06-guide:01-structure.md': guideFile('01-structure.md', SECTION_ONE),
      'ch06-guide:02-performance.md': guideFile('02-performance.md', SECTION_TWO),
      'sysprog:src/io.c': makeFile(),
    },
  }).install()
}

describe('The Reader', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('opens a guide from the rail and reads it like a book', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/chat'
    const screen = await render(<App />)

    // The rail shows the guide as one row, not a folder of files.
    const row = screen.getByRole('button', { name: /Guide: Chapter 6: Filesystems/ })
    await expect.element(row).toBeVisible()
    expect(row.element().textContent).toContain('2 sections')
    await row.click()
    expect(window.location.hash).toBe('#/n/default/read/ch06-guide')

    // Contents: title, summary, sections, and a way in.
    const reader = screen.getByRole('region', { name: 'Chapter 6: Filesystems' })
    await expect
      .element(reader.getByRole('heading', { name: 'Chapter 6: Filesystems' }))
      .toBeVisible()
    await expect.element(reader.getByText('From platters to stat().')).toBeVisible()
    await expect.element(reader.getByRole('link', { name: /Performance/ })).toBeVisible()
    await reader.getByRole('link', { name: 'Start reading' }).click()

    // A section, set for reading, with its goals and the guide's blocks.
    await expect
      .element(reader.getByRole('heading', { name: 'Filesystem Structure' }))
      .toBeVisible()
    await expect.element(reader.getByText('Section 1 of 2 · book pp. 253–257')).toBeVisible()
    await expect
      .element(reader.getByText('Explain why partitions have block groups.'))
      .toBeVisible()
    await expect.element(reader.getByText('“A block group is a partition”')).toBeVisible()
    await expect
      .element(reader.getByRole('link', { name: /Disk geometry 3D/ }))
      .toHaveAttribute('href', 'https://learn.example/ch06/disk-geometry/')
    await reader.getByRole('button', { name: 'The transfer' }).click()
    await expect.element(reader.getByText('Not quite.')).toBeVisible()
    await reader.getByRole('button', { name: 'The seek' }).click()
    await expect.element(reader.getByText('Right.')).toBeVisible()
    const answer = reader.getByText('It takes 512 blocks.')
    await expect.element(answer).not.toBeVisible()
    await reader.getByText('Show answer').click()
    await expect.element(answer).toBeVisible()

    // A book citation opens like a footnote, and can move to the sidebar.
    const bookRef = reader.getByRole('button', { name: 'Open sysprog:src/io.c#L3-5' })
    await expect.element(bookRef).toHaveTextContent('p. 259')
    await bookRef.click()
    const sheet = screen.getByRole('dialog', { name: 'Cited source' })
    await expect.element(sheet.getByText('read_all')).toBeVisible()
    await sheet.getByRole('button', { name: 'Open in sidebar' }).click()
    await expect.element(sheet).not.toBeInTheDocument()
    await expect.element(screen.getByRole('region', { name: 'Open file' })).toBeVisible()

    // A link to another section, and Next, move through the guide.
    await reader.getByRole('link', { name: /Next.*Performance/ }).click()
    await expect.element(reader.getByRole('heading', { name: 'Performance' })).toBeVisible()
    expect(window.location.hash).toBe('#/n/default/read/ch06-guide/02-performance.md')

    // The contents remember where you were.
    await reader.getByRole('link', { name: 'Chapter 6: Filesystems' }).first().click()
    await expect.element(reader.getByRole('link', { name: 'Continue: Performance' })).toBeVisible()
  })

  it('opens a guide ref from chat at its section', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open ch06-guide:02-performance.md#L3' }).click()
    expect(window.location.hash).toBe('#/n/default/read/ch06-guide/02-performance.md/L3')
    await expect.element(screen.getByRole('heading', { name: 'Performance' })).toBeVisible()
    await expect.element(screen.getByText('Contiguous reads win.')).toBeVisible()
  })

  it('fills a phone with the section and keeps previous and next in reach', async () => {
    await page.viewport(390, 844)
    restoreApi = install()
    window.location.hash = '#/read/ch06-guide/01-structure.md'
    const screen = await render(<App />)
    await expect
      .element(screen.getByRole('heading', { name: 'Filesystem Structure' }))
      .toBeVisible()
    const bar = screen.getByRole('navigation', { name: 'Section navigation' })
    await expect.element(bar.getByText('1 / 2 · Contents')).toBeVisible()
    await bar.getByRole('link', { name: 'Next: Performance' }).click()
    await expect.element(screen.getByRole('heading', { name: 'Performance' })).toBeVisible()
  })
})
