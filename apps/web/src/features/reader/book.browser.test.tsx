import type { BookDto } from '@corvus/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeFile, makeMessage, makeSource, makeThread } from '../../test/fakeApi.ts'

const FRONT = [
  '<!-- b:111111 -->',
  '# Chapter 6: Filesystems',
  '',
  '<!-- b:222222 -->',
  '## Contents',
  '',
  '<!-- b:333333 -->',
  '- [Disks](#disks) — p. 248',
  '',
  '<a id="book-page-247"></a>',
  '<!-- source: ch06.pdf | book-page: 247 -->',
  '',
  '<!-- b:444444 -->',
  'In Chapter 1, we introduced files.',
  '',
].join('\n')

const DISKS = [
  '<a id="book-page-248"></a>',
  '<!-- source: ch06.pdf | chapter-pdf-page: 2 | book-page: 248 -->',
  '',
  '<a id="disks"></a>',
  '',
  '<!-- b:aaaaaa -->',
  '## Disks',
  '',
  '<!-- b:bbbbbb -->',
  'A platter has two surfaces. See [the structure](#structure).',
  '',
  '<!-- b:cccccc -->',
  '![Figure 6-1: A surface](../assets/ch06/figure-6-1.png)',
  '',
  '<a id="book-page-249"></a>',
  '<!-- source: ch06.pdf | chapter-pdf-page: 3 | book-page: 249 -->',
  '',
  '<!-- b:dddddd -->',
  'Tracks hold sectors.',
  '',
].join('\n')

const STRUCTURE = [
  '<a id="structure"></a>',
  '',
  '<!-- b:eeeeee -->',
  '## Structure',
  '',
  '<!-- b:ffffff -->',
  'Block groups.',
  '',
].join('\n')

const BOOK: BookDto = {
  id: 'sysprog-book',
  title: 'System Programming in Linux',
  author: 'Stewart N. Weiss',
  chapters: [
    {
      id: 'ch06',
      title: 'Chapter 6: Filesystems',
      block: 'b111111',
      pages: '247–250',
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-disks.md',
          slug: 'disks',
          title: 'Disks',
          block: 'baaaaaa',
          pages: '248–249',
          anchors: ['book-page-248', 'disks', 'book-page-249'],
        },
        {
          file: 'ch06/02-structure.md',
          slug: 'structure',
          title: 'Structure',
          block: 'beeeeee',
          pages: '250',
          anchors: ['structure'],
        },
      ],
    },
  ],
}

function bookFile(path: string, text: string) {
  return makeFile({ ref: `sysprog-book:${path}`, sourceId: 'sysprog-book', path, text })
}

function install() {
  return createFakeApi({
    sources: [
      makeSource(),
      makeSource({
        id: 'sysprog-book',
        kind: 'book',
        git: null,
        files: 3,
        watching: false,
        guide: null,
        book: { title: BOOK.title, chapters: [{ id: 'ch06', title: 'Chapter 6: Filesystems' }] },
      }),
    ],
    threads: [makeThread({ id: 't1', title: 'Book chat' })],
    messagesByThread: {
      t1: [
        makeMessage({
          id: 1,
          threadId: 't1',
          role: 'assistant',
          content: 'Tracks are on `sysprog-book:ch06/01-disks.md#L19`.',
        }),
      ],
    },
    books: { 'sysprog-book': BOOK },
    files: {
      'sysprog-book:ch06/00-front.md': bookFile('ch06/00-front.md', FRONT),
      'sysprog-book:ch06/01-disks.md': bookFile('ch06/01-disks.md', DISKS),
      'sysprog-book:ch06/02-structure.md': bookFile('ch06/02-structure.md', STRUCTURE),
    },
  }).install()
}

describe('The Reader on a book', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('expands the book in the rail and reads a section as transcribed', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/chat'
    const screen = await render(<App />)

    const row = screen.getByRole('button', { name: /Book: System Programming in Linux/ })
    await expect.element(row).toHaveAttribute('aria-expanded', 'false')
    await row.click()
    await expect.element(row).toHaveAttribute('aria-expanded', 'true')
    const chapterRow = screen.getByRole('button', { name: /Filesystems/ })
    await chapterRow.click()
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06')
    await expect.element(chapterRow).toHaveAttribute('aria-current', 'page')

    // The contents page: the chapter, its opening text, and its sections with pages.
    const reader = screen.getByRole('region', { name: 'System Programming in Linux' })
    await expect.element(reader.getByRole('heading', { name: /Filesystems/ })).toBeVisible()
    await expect.element(reader.getByText('In Chapter 1, we introduced files.')).toBeVisible()
    await expect.element(reader.getByText('pp. 248–249')).toBeVisible()
    await reader.getByRole('link', { name: 'Start reading' }).click()

    // The section: markers hidden, its heading as the title, page numbers, the figure.
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06/disks')
    await expect.element(reader.getByRole('heading', { name: 'Disks', level: 1 })).toBeVisible()
    await expect.element(reader.getByText('Tracks hold sectors.')).toBeVisible()
    const body = reader.element().querySelector('.reader-body')
    expect(body?.textContent).not.toContain('b:')
    expect(body?.querySelectorAll('h2')).toHaveLength(0)
    expect([...(body?.querySelectorAll('.book-page') ?? [])].map((p) => p.textContent)).toEqual([
      '248',
      '249',
    ])
    expect(body?.querySelector('[data-block="bdddddd"]')?.textContent).toBe('Tracks hold sectors.')
    expect(body?.querySelector('img')?.getAttribute('src')).toBe(
      '/api/notebooks/default/books/sysprog-book/assets/ch06/figure-6-1.png',
    )

    // An anchor in another section opens that section.
    await reader.getByRole('link', { name: 'the structure' }).click()
    await expect.element(reader.getByRole('heading', { name: 'Structure', level: 1 })).toBeVisible()
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06/structure')
  })

  it('opens a book ref from chat at its section and lines', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open sysprog-book:ch06/01-disks.md#L19' }).click()
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06/disks/L19')
    const cited = screen.getByText('Tracks hold sectors.')
    await expect.element(cited).toBeVisible()
    await expect.element(cited).toHaveClass('reader-cited')
  })

  it('lands on a block and flashes it', async () => {
    await page.viewport(390, 844)
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks/bbbbbbb'
    const screen = await render(<App />)
    const block = screen.getByText(/A platter has two surfaces/)
    await expect.element(block).toHaveClass('reader-cited')
    const bar = screen.getByRole('navigation', { name: 'Section navigation' })
    await expect.element(bar.getByText('1 / 2 · Contents')).toBeVisible()
  })
})
