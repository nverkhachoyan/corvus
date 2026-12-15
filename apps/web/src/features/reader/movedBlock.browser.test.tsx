import type { BookDto } from '@corvus/shared/books'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { resetReadingStore } from '../../state/reading.ts'
import { createFakeApi, makeFile, makeSource } from '../../test/fakeApi.ts'

const FRONT = ['<!-- b:111111 -->', '# Chapter 6: Filesystems', ''].join('\n')
const DISKS = [
  '<!-- b:aaaaaa -->',
  '## Disks',
  '',
  '<!-- b:bbbbbb -->',
  'A platter has two surfaces.',
  '',
].join('\n')
const STRUCTURE = [
  '<!-- b:eeeeee -->',
  '## Structure',
  '',
  '<!-- b:ffffff -->',
  'Groups.',
  '',
].join('\n')

const BOOK: BookDto = {
  id: 'bk',
  title: 'Filesystems Book',
  author: 'Author',
  fromPdf: false,
  chapters: [
    {
      id: 'ch06',
      title: 'Chapter 6: Filesystems',
      block: 'b111111',
      pages: null,
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-disks.md',
          slug: 'disks',
          title: 'Disks',
          block: 'baaaaaa',
          pages: null,
          anchors: [],
        },
        {
          file: 'ch06/02-structure.md',
          slug: 'structure',
          title: 'Structure',
          block: 'beeeeee',
          pages: null,
          anchors: [],
        },
      ],
    },
  ],
}

const file = (path: string, text: string, ref = `bk:${path}`) =>
  makeFile({ ref, sourceId: 'bk', path, text })

function install(asked: string) {
  return createFakeApi({
    sources: [
      makeSource(),
      makeSource({
        id: 'bk',
        kind: 'book',
        git: null,
        files: 3,
        watching: false,
        book: { title: BOOK.title, chapters: [{ id: 'ch06', title: 'Chapter 6: Filesystems' }] },
      }),
    ],
    books: { bk: BOOK },
    files: {
      'bk:ch06/00-front.md': file('ch06/00-front.md', FRONT),
      'bk:ch06/01-disks.md': file('ch06/01-disks.md', DISKS),
      'bk:ch06/02-structure.md': file('ch06/02-structure.md', STRUCTURE),
      // The server follows the block to the section that holds it now.
      [asked]: file('ch06/01-disks.md', DISKS, asked),
    },
  }).install()
}

describe('a cite to a block whose section moved', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    resetReadingStore()
  })

  it('opens the section that holds the block when the cited section is gone', async () => {
    await page.viewport(1440, 900)
    restoreApi = install('bk:ch06/00-front.md#bbbbbbb')
    window.location.hash = '#/n/default/read/bk/ch06/old-disks/bbbbbbb'
    const screen = await render(<App />)
    await expect
      .element(screen.getByText('A platter has two surfaces.'))
      .toHaveClass('reader-cited')
    expect(window.location.hash).toBe('#/n/default/read/bk/ch06/disks/bbbbbbb')
  })

  it('moves on when the cited section no longer holds the block', async () => {
    await page.viewport(1440, 900)
    restoreApi = install('bk:ch06/02-structure.md#bbbbbbb')
    window.location.hash = '#/n/default/read/bk/ch06/structure/bbbbbbb'
    const screen = await render(<App />)
    await expect
      .element(screen.getByText('A platter has two surfaces.'))
      .toHaveClass('reader-cited')
    expect(window.location.hash).toBe('#/n/default/read/bk/ch06/disks/bbbbbbb')
  })
})
