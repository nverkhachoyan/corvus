import type { PassageCardDto } from '@corvus/shared/artifacts'
import type { AsideDto, BookDto, BookFlagDto } from '@corvus/shared/books'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { useFixStore } from '../../state/flags.ts'
import { resetReadingStore } from '../../state/reading.ts'
import {
  createFakeApi,
  type FakeApiOptions,
  makeFile,
  makeFlashcardsArtifact,
  makeMessage,
  makeProvider,
  makeSource,
  makeThread,
} from '../../test/fakeApi.ts'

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
  fromPdf: false,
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

function aside(overrides: Partial<AsideDto>): AsideDto {
  return {
    id: 'a1',
    bookId: 'sysprog-book',
    block: 'bdddddd',
    file: 'ch06/01-disks.md',
    scope: 'paragraph',
    kind: 'explain',
    title: 'See the geometry',
    body: 'A block is one or more sectors ([p. 248](sysprog-book:ch06/01-disks.md#bbbbbbb)).',
    cites: ['sysprog-book:ch06/01-disks.md#bdddddd'],
    outside: [],
    explorer: null,
    sourceThreadId: null,
    createdAt: '2026-11-29T10:00:00Z',
    createdBy: 'corvus',
    stale: false,
    missing: false,
    ...overrides,
  }
}

const ASIDES: AsideDto[] = [
  aside({}),
  aside({
    id: 'a2',
    block: 'baaaaaa',
    scope: 'section',
    kind: 'update',
    title: 'Most new disks are SSDs',
    body: 'No platters at all.',
    outside: [{ title: 'SSD primer', url: 'https://example.com/ssd', by: null }],
  }),
  aside({
    id: 'a3',
    block: 'bbbbbbb',
    title: 'A changed passage',
    body: 'Text still shows.',
    stale: true,
  }),
]

function bookFile(path: string, text: string) {
  return makeFile({ ref: `sysprog-book:${path}`, sourceId: 'sysprog-book', path, text })
}

function fakeBookApi(extra: Partial<FakeApiOptions> = {}) {
  return createFakeApi({
    sources: [
      makeSource(),
      makeSource({
        id: 'sysprog-book',
        kind: 'book',
        git: null,
        files: 3,
        watching: false,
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
    asides: { 'sysprog-book': ASIDES },
    files: {
      'sysprog-book:ch06/00-front.md': bookFile('ch06/00-front.md', FRONT),
      'sysprog-book:ch06/01-disks.md': bookFile('ch06/01-disks.md', DISKS),
      'sysprog-book:ch06/02-structure.md': bookFile('ch06/02-structure.md', STRUCTURE),
    },
    ...extra,
  })
}

function install(extra: Partial<FakeApiOptions> = {}) {
  return fakeBookApi(extra).install()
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

    // The section: markers and page numbers hidden, its heading as the title, the figure.
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06/disks')
    await expect.element(reader.getByRole('heading', { name: 'Disks', level: 1 })).toBeVisible()
    await expect.element(reader.getByText('Tracks hold sectors.')).toBeVisible()
    const body = reader.element().querySelector('.reader-body')
    expect(body?.textContent).not.toContain('b:')
    expect(body?.querySelectorAll('h2')).toHaveLength(0)
    const pages = [...(body?.querySelectorAll('.book-page') ?? [])]
    expect(pages.map((p) => [p.getAttribute('data-page'), p.textContent])).toEqual([
      ['248', ''],
      ['249', ''],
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

  it('shows which sections are due for recall on the contents page', async () => {
    await page.viewport(1440, 900)
    const day = 24 * 60 * 60 * 1000
    const recall = (file: string, outcome: 'solid' | 'partial', dueIn: number) => ({
      chapter: 'ch06',
      file,
      outcome,
      peeked: false,
      gaps: '',
      recalledAt: new Date(Date.now() - 3 * day).toISOString(),
      attempts: 1,
      dueAt: new Date(Date.now() + dueIn).toISOString(),
    })
    restoreApi = install({
      recalls: {
        'sysprog-book': [
          recall('ch06/01-disks.md', 'partial', -day),
          recall('ch06/02-structure.md', 'solid', 4 * day - 60_000),
        ],
      },
    })
    window.location.hash = '#/n/default/read/sysprog-book/ch06'
    const screen = await render(<App />)
    await expect.element(screen.getByText('Recall due', { exact: true })).toBeVisible()
    await expect.element(screen.getByText('Recalled well · again in 4 days')).toBeVisible()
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

  it('reads the whole chapter on one page, and goes back to sections', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06'
    const screen = await render(<App />)
    const reader = screen.getByRole('region', { name: 'System Programming in Linux' })
    await reader.getByRole('button', { name: 'Whole chapter' }).click()

    // Every section on the page under its own heading, the opening text and contents above.
    await expect.element(reader.getByRole('heading', { name: 'Disks', level: 2 })).toBeVisible()
    await expect.element(reader.getByText('Block groups.')).toBeInTheDocument()
    await expect.element(reader.getByText('In Chapter 1, we introduced files.')).toBeVisible()
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06')
    expect(localStorage.getItem('corvus.readingMode')).toBe('chapter')
    const sections = reader.element().querySelectorAll('.chapter-section')
    expect([...sections].map((s) => s.getAttribute('data-section'))).toEqual([
      'ch06/01-disks.md',
      'ch06/02-structure.md',
    ])
    // A section's own heading is its title, not repeated in its text.
    expect(sections[0]?.querySelectorAll('.markdown h2')).toHaveLength(0)

    // An anchor in another section scrolls to it on this page.
    await reader.getByRole('link', { name: 'the structure' }).click()
    await expect.element(reader.getByText('Block groups.')).toBeInViewport()
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06')
    // The contents follow the section being read.
    await expect
      .element(reader.getByRole('link', { name: /^2 Structure/ }))
      .toHaveAttribute('aria-current', 'true')

    // Back to sections from the top of the page: the contents page.
    await reader.getByRole('button', { name: 'By section' }).click()
    await expect.element(reader.getByRole('link', { name: 'Start reading' })).toBeVisible()
    expect(reader.element().querySelector('.chapter-section')).toBeNull()
    expect(window.location.hash).toBe('#/n/default/read/sysprog-book/ch06')
    expect(localStorage.getItem('corvus.readingMode')).toBe('sections')
  })

  it('gives the chapter’s opening paragraphs their own actions and page', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06'
    const screen = await render(<App />)
    const reader = screen.getByRole('region', { name: 'System Programming in Linux' })
    const opening = reader.getByText('In Chapter 1, we introduced files.')
    await expect.element(opening).toHaveAttribute('data-block', 'b444444')
    await opening.hover()
    const actions = screen.getByRole('toolbar', { name: 'Paragraph actions' })
    await expect.element(actions.getByText('p. 247')).toBeVisible()

    // The same on the whole chapter, which has no chapter-wide PDF page to open.
    await reader.getByRole('button', { name: 'Whole chapter' }).click()
    await expect.element(reader.getByRole('heading', { name: 'Disks', level: 2 })).toBeVisible()
    await reader.getByText('In Chapter 1, we introduced files.').hover()
    await expect.element(actions.getByText('p. 247')).toBeVisible()
    await reader.getByRole('button', { name: 'More section actions' }).click()
    await expect.element(screen.getByRole('menuitem', { name: 'Warm-up questions' })).toBeVisible()
    await expect
      .element(screen.getByRole('menuitem', { name: 'Whole chapter on one page' }))
      .not.toBeInTheDocument()
  })

  it('switches a section to the whole chapter from its menu', async () => {
    await page.viewport(390, 844)
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06/structure'
    const screen = await render(<App />)
    const reader = screen.getByRole('region', { name: 'System Programming in Linux' })
    await expect.element(reader.getByRole('heading', { name: 'Structure', level: 1 })).toBeVisible()
    await reader.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Whole chapter on one page' }).click()

    // The page keeps the reader's place: the section they were on, with the bar to move on.
    await expect.element(reader.getByText('Block groups.')).toBeInViewport()
    const bar = screen.getByRole('navigation', { name: 'Section navigation' })
    await expect.element(bar.getByText('2 / 2 · Contents')).toBeVisible()
    await bar.getByRole('button', { name: 'Previous: Disks' }).click()
    await expect.element(bar.getByText('1 / 2 · Contents')).toBeVisible()
  })

  it('lands on a cited block in the whole chapter', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.readingMode', 'chapter')
    resetReadingStore()
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06/structure/bffffff'
    const screen = await render(<App />)
    const block = screen.getByText('Block groups.')
    await expect.element(block).toHaveClass('reader-cited')
    await expect.element(block).toBeInViewport()
    await expect
      .element(screen.getByRole('heading', { name: 'Disks', level: 2 }))
      .toBeInTheDocument()
  })

  it('shows asides collapsed under their blocks and opens one with its note', async () => {
    await page.viewport(1440, 900)
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    const geometry = screen.getByRole('button', { name: /Corvus See the geometry/ })
    await expect.element(geometry).toHaveAttribute('aria-expanded', 'false')

    // Each aside sits right after its block; the section aside under the page title.
    const body = screen.container.querySelector('.reader-body .markdown')
    const order = [...(body?.children ?? [])].map(
      (el) =>
        el.getAttribute('data-block') ?? (el.classList.contains('aside-list') ? 'asides' : ''),
    )
    expect(order.filter(Boolean)).toEqual([
      'asides',
      'bbbbbbb',
      'asides',
      'bcccccc',
      'bdddddd',
      'asides',
    ])
    await expect.element(screen.getByText('newer than the book')).toBeVisible()
    await expect.element(screen.getByText('passage changed')).toBeVisible()

    await geometry.click()
    await expect.element(screen.getByText(/A block is one or more sectors/)).toBeVisible()

    // A book ref in the note opens the citation sheet, not another page.
    await screen.getByRole('button', { name: 'Open sysprog-book:ch06/01-disks.md#bbbbbbb' }).click()
    await expect.element(screen.getByRole('dialog', { name: 'Cited source' })).toBeVisible()
  })

  it('folds the cards that cite a paragraph under it, to answer and rate in place', async () => {
    await page.viewport(1440, 900)
    const passage = (overrides: Partial<PassageCardDto>): PassageCardDto => ({
      file: 'ch06/01-disks.md',
      block: 'bdddddd',
      deckId: 'd1',
      deckTitle: 'Disks deck',
      cardIndex: 0,
      front: 'What do tracks hold?',
      back: 'Sectors.',
      state: 'review',
      dueAt: '2026-01-01T00:00:00Z',
      isDue: true,
      lapses: 0,
      ...overrides,
    })
    const api = fakeBookApi({
      artifacts: [makeFlashcardsArtifact({ title: 'Disks deck' })],
      passageCards: {
        'sysprog-book': [
          passage({}),
          passage({
            cardIndex: 1,
            front: 'How many surfaces?',
            back: 'Two.',
            state: 'review',
            dueAt: '2099-01-01T00:00:00Z',
            isDue: false,
          }),
        ],
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)

    const row = screen.getByRole('button', { name: '2 cards · 1 due' })
    await expect.element(row).toHaveAttribute('aria-expanded', 'false')
    const block = screen.container.querySelector('[data-block="bdddddd"]')
    expect(block?.nextElementSibling?.classList.contains('passage-cards')).toBe(true)
    await expect.element(screen.getByText('What do tracks hold?')).not.toBeInTheDocument()

    await row.click()
    const list = screen.getByRole('list', { name: 'Cards on this passage' })
    await expect.element(list.getByText('What do tracks hold?')).toBeVisible()
    await expect.element(list.getByText('Due')).toBeVisible()
    await expect.element(list.getByText(/^Next review in/)).toBeVisible()
    await expect.element(list.getByText('Sectors.')).not.toBeInTheDocument()

    const first = list.getByRole('listitem').first()
    await first.getByRole('button', { name: 'Show answer' }).click()
    await expect.element(first.getByText('Sectors.')).toBeVisible()
    await first.getByRole('button', { name: 'Good' }).click()
    await expect.element(first.getByText('Rated Good')).toBeVisible()
    await expect.element(first.getByText(/^Next review/)).toBeVisible()
    expect(
      api.calls.some(
        (c) => c.method === 'POST' && c.pathname.endsWith('/artifacts/d1/cards/0/review'),
      ),
    ).toBe(true)

    // A card that isn't due shows its answer but can't be rated early.
    const second = list.getByRole('listitem').nth(1)
    await second.getByRole('button', { name: 'Show answer' }).click()
    await expect.element(second.getByText('Two.')).toBeVisible()
    await expect.element(second.getByRole('button', { name: 'Good' })).not.toBeInTheDocument()
  })

  it("says when an aside's passage changed, and removes an aside after asking", async () => {
    await page.viewport(390, 844)
    restoreApi = install()
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: /Corvus A changed passage/ }).click()
    await expect.element(screen.getByText('Text still shows.')).toBeVisible()
    await expect.element(screen.getByText(/passage has changed/)).toBeVisible()

    await screen.getByRole('button', { name: 'Remove A changed passage' }).click()
    await screen.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await expect
      .element(screen.getByRole('button', { name: /Corvus A changed passage/ }))
      .not.toBeInTheDocument()
  })
})

describe('Flags of a book from a PDF', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    // The fix view's open block is app state; a test that leaves it open mustn't open it later.
    useFixStore.getState().close()
  })

  const flag = (over: Partial<BookFlagDto>): BookFlagDto => ({
    id: 'f1',
    chapter: 'ch06',
    block: 'bdddddd',
    file: 'ch06/01-disks.md',
    kind: 'hyphen',
    reason: 'line-end hyphen: “sectors” decided without the word elsewhere in the PDF',
    pdfPage: 3,
    image: 'flags/ch06/page-003.png',
    status: 'open',
    stale: false,
    agentEdit: null,
    ...over,
  })

  function installFlags(
    extra: Partial<FakeApiOptions> = {},
    first: Partial<BookFlagDto> = {},
    disks: string = DISKS,
  ) {
    const api = createFakeApi({
      ...extra,
      sources: [
        makeSource({ id: 'sysprog-book', kind: 'book', git: null, files: 3, watching: false }),
      ],
      books: { 'sysprog-book': BOOK },
      flags: {
        'sysprog-book': [
          flag(first),
          flag({
            id: 'f2',
            block: 'bbbbbbb',
            kind: 'code-font',
            reason: 'code font as prose',
            pdfPage: 2,
            image: 'flags/ch06/page-002.png',
          }),
          flag({
            id: 'f3',
            block: null,
            file: null,
            kind: 'no-text',
            reason: 'the page has no text layer',
            pdfPage: 9,
            image: 'flags/ch06/page-009.png',
          }),
        ],
      },
      files: {
        'sysprog-book:ch06/00-front.md': bookFile('ch06/00-front.md', FRONT),
        'sysprog-book:ch06/01-disks.md': bookFile('ch06/01-disks.md', disks),
        'sysprog-book:ch06/02-structure.md': bookFile('ch06/02-structure.md', STRUCTURE),
      },
    })
    return { api, restore: api.install() }
  }

  it('counts what is left to check on the contents page', async () => {
    await page.viewport(390, 844)
    const { restore } = installFlags()
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06'
    const screen = await render(<App />)
    await expect.element(screen.getByText('pp. 248–249 · 2 to check')).toBeVisible()
    await expect.element(screen.getByRole('heading', { name: 'Pages to check' })).toBeVisible()
    await expect.element(screen.getByRole('link', { name: 'Page 9 of the PDF' })).toBeVisible()
    await expect.element(screen.getByText(/3 places still need checking/)).toBeVisible()
  })

  it('asks before closing the fix view over a typed fix', async () => {
    await page.viewport(390, 844)
    const { api, restore } = installFlags()
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    const text = sheet.getByRole('textbox', { name: 'The block’s Markdown' })
    await text.fill('Tracks hold many sectors.')

    // Escape asks; keeping it leaves the fix as typed.
    await userEvent.keyboard('{Escape}')
    const ask = screen.getByRole('alertdialog', { name: 'Discard your fix?' })
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(ask).not.toBeInTheDocument()
    await expect.element(text).toHaveValue('Tracks hold many sectors.')

    // The close button asks too; discarding closes it unsaved.
    await sheet.getByRole('button', { name: 'Close' }).click()
    await screen
      .getByRole('alertdialog', { name: 'Discard your fix?' })
      .getByRole('button', { name: 'Discard' })
      .click()
    await expect.element(sheet).not.toBeInTheDocument()
    expect(api.calls.some((c) => c.pathname.endsWith('/blocks/bdddddd/fix'))).toBe(false)
    await expect.element(screen.getByRole('alertdialog')).not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'More section actions' }).hover()

    // Unchanged, it closes at once.
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    await expect.element(text).toHaveValue('Tracks hold sectors.')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect.element(sheet).not.toBeInTheDocument()
    await expect.element(screen.getByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('marks a flagged block, shows its page and saves a fix or accepts it', async () => {
    await page.viewport(390, 844)
    const { api, restore } = installFlags()
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)

    await expect
      .element(screen.getByRole('button', { name: /Check against page/ }))
      .not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    const rows = screen.getByRole('button', { name: /Check against page/ })
    await expect.element(rows.first()).toBeVisible()
    expect(rows.elements().map((r) => r.textContent)).toEqual([
      'Check against page 2 of the PDF',
      'Check against page 3 of the PDF',
    ])

    // The fix view: the page image, the reason and the block's Markdown.
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    await expect
      .element(sheet.getByRole('img', { name: 'Page 3 of the PDF' }))
      .toHaveAttribute('src', '/api/notebooks/default/books/sysprog-book/flags/ch06/page-003.png')
    await expect.element(sheet.getByText(/Line-end hyphen: “sectors”/)).toBeVisible()
    const text = sheet.getByRole('textbox', { name: 'The block’s Markdown' })
    await expect.element(text).toHaveValue('Tracks hold sectors.')
    await expect.element(sheet.getByRole('button', { name: 'Save fix' })).toBeDisabled()
    await text.fill('Tracks hold many sectors.')
    await sheet.getByRole('button', { name: 'Save fix' }).click()
    await expect.element(screen.getByText('Tracks hold many sectors.')).toBeVisible()
    expect(
      api.calls.some((c) => c.method === 'POST' && c.pathname.endsWith('/blocks/bdddddd/fix')),
    ).toBe(true)
    await expect
      .element(screen.getByRole('button', { name: /Check against page 3/ }))
      .not.toBeInTheDocument()

    // Accepting the other closes its flag without changing the text.
    await screen.getByRole('button', { name: 'Check against page 2 of the PDF' }).click()
    await screen.getByRole('button', { name: 'It’s right' }).click()
    await expect
      .element(screen.getByRole('button', { name: /Check against page/ }))
      .not.toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'POST' && c.pathname.endsWith('/flags/f2'))).toBe(
      true,
    )
  })

  it('joins a block the PDF broke off the paragraph above it', async () => {
    await page.viewport(390, 844)
    // Without the figure, the flagged block sits right under a paragraph, across a page break.
    const figure = '<!-- b:cccccc -->\n![Figure 6-1: A surface](../assets/ch06/figure-6-1.png)\n\n'
    const { api, restore } = installFlags({}, {}, DISKS.replace(figure, ''))
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    const text = sheet.getByRole('textbox', { name: 'The block’s Markdown' })

    await sheet.getByRole('button', { name: 'Join with the block above' }).click()
    await expect
      .element(text)
      .toHaveValue(
        'A platter has two surfaces. See [the structure](#structure). Tracks hold sectors.',
      )
    await expect.element(sheet.getByText('What the fix changes')).toBeVisible()
    // Keeping them apart puts the block back as it was.
    await sheet.getByRole('button', { name: 'Keep them apart' }).click()
    await expect.element(text).toHaveValue('Tracks hold sectors.')
    await expect.element(sheet.getByRole('button', { name: 'Save fix' })).toBeDisabled()

    await sheet.getByRole('button', { name: 'Join with the block above' }).click()
    await sheet.getByRole('button', { name: 'Save fix' }).click()
    await expect.element(sheet).not.toBeInTheDocument()
    const call = api.calls.find(
      (c) => c.method === 'POST' && c.pathname.endsWith('/blocks/bdddddd/fix'),
    )
    expect(call?.body).toEqual({
      text: 'A platter has two surfaces. See [the structure](#structure). Tracks hold sectors.',
      joinAbove: true,
    })
  })

  it('undoes a saved fix from the extraction notes', async () => {
    await page.viewport(390, 844)
    const { api, restore } = installFlags()
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    await sheet
      .getByRole('textbox', { name: 'The block’s Markdown' })
      .fill('Tracks hold many sectors.')
    await sheet.getByRole('button', { name: 'Save fix' }).click()
    await expect.element(screen.getByText('Tracks hold many sectors.')).toBeVisible()

    await expect.element(screen.getByText('You fixed this block.')).toBeVisible()
    await screen.getByRole('button', { name: 'Undo fix' }).click()
    await expect.element(screen.getByText('Tracks hold sectors.')).toBeVisible()
    await expect.element(screen.getByText('You fixed this block.')).not.toBeInTheDocument()
    await expect
      .element(screen.getByRole('button', { name: 'Check against page 3 of the PDF' }))
      .toBeVisible()
    expect(
      api.calls.some((c) => c.method === 'POST' && c.pathname.endsWith('/fixes/obdddddd/undo')),
    ).toBe(true)
  })

  it('gives the fix view the window: the page wide enough to read, the editor its lines', async () => {
    await page.viewport(1280, 800)
    const { restore } = installFlags()
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    await expect.element(sheet).toBeVisible()
    const width = sheet.element().getBoundingClientRect().width
    expect(width).toBeGreaterThan(1100)
    const pageImage = sheet.getByRole('img', { name: 'Page 3 of the PDF' }).element()
    expect(pageImage.getBoundingClientRect().width).toBeGreaterThan(600)
    // A one-line block gets a small editor, not the column's height.
    const editor = sheet.getByRole('textbox', { name: 'The block’s Markdown' }).element()
    expect(editor.getBoundingClientRect().height).toBeLessThan(200)
  })

  it('offers no join when the block above is a heading or a figure', async () => {
    await page.viewport(390, 844)
    const { restore } = installFlags()
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    for (const pdfPage of [2, 3]) {
      await screen.getByRole('button', { name: `Check against page ${pdfPage} of the PDF` }).click()
      const sheet = screen.getByRole('dialog', { name: `Page ${pdfPage} of the PDF` })
      await expect.element(sheet.getByRole('textbox')).toBeVisible()
      await expect
        .element(sheet.getByRole('button', { name: 'Join with the block above' }))
        .not.toBeInTheDocument()
      await sheet.getByRole('button', { name: 'Close' }).click()
      await expect.element(sheet).not.toBeInTheDocument()
    }
  })

  it('asks the agent to redo a block and shows what the fix and the agent changed', async () => {
    await page.viewport(390, 844)
    const { restore } = installFlags({
      providers: [makeProvider({ images: true })],
      blockAnswers: {
        bdddddd: { ok: true, changed: true, reasons: [], text: 'Tracks hold\nsectors.' },
        bbbbbbb: { ok: false, changed: true, reasons: ['characters added: “x”'], text: 'x' },
      },
    })
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()

    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    await sheet.getByRole('button', { name: 'Ask the agent' }).click()
    const text = sheet.getByRole('textbox', { name: 'The block’s Markdown' })
    await expect.element(text).toHaveValue('Tracks hold\nsectors.')
    await expect.element(sheet.getByText(/agent’s version is in the editor/)).toBeVisible()
    await expect.element(sheet.getByText('What the fix changes')).toBeVisible()
    await expect.element(sheet.getByRole('button', { name: 'Save fix' })).toBeEnabled()
    await sheet.getByRole('button', { name: 'Close' }).click()
    await screen
      .getByRole('alertdialog', { name: 'Discard your fix?' })
      .getByRole('button', { name: 'Discard' })
      .click()
    await expect.element(screen.getByRole('alertdialog')).not.toBeInTheDocument()
    // Off the paragraphs, so their hover toolbar doesn't cover the next row.
    await screen.getByRole('button', { name: 'More section actions' }).hover()

    // A refused answer leaves the block as it is and says why.
    await screen.getByRole('button', { name: 'Check against page 2 of the PDF' }).click()
    const other = screen.getByRole('dialog', { name: 'Page 2 of the PDF' })
    await other.getByRole('button', { name: 'Ask the agent' }).click()
    await expect.element(other.getByText(/changed the wording, so it isn’t used/)).toBeVisible()
    await expect.element(other.getByRole('button', { name: 'Save fix' })).toBeDisabled()
  })

  it('shows the agent pass’s edit of the page, and no ask without a provider that sees', async () => {
    await page.viewport(390, 844)
    const agentEdit = {
      model: 'sonnet',
      oldText: 'Tracks.\n\n|a|b|\n',
      newText: 'Tracks.\n\n| a | b |\n',
    }
    const { restore } = installFlags({}, { agentEdit })
    restoreApi = restore
    window.location.hash = '#/n/default/read/sysprog-book/ch06/disks'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await screen.getByRole('menuitem', { name: 'Show 2 extraction notes' }).click()
    await screen.getByRole('button', { name: 'Check against page 3 of the PDF' }).click()
    const sheet = screen.getByRole('dialog', { name: 'Page 3 of the PDF' })
    await expect.element(sheet.getByRole('textbox')).toBeVisible()
    expect(sheet.getByRole('button', { name: 'Ask the agent' }).elements()).toHaveLength(0)
    await sheet.getByText('What the agent changed on this page').click()
    await expect.element(sheet.getByText('| a | b |', { exact: false })).toBeVisible()
    await expect.element(sheet.getByText('|a|b|', { exact: false })).toBeVisible()
  })

  it('opens the original PDF page of a block, at the top of a section too', async () => {
    await page.viewport(390, 844)
    const disks = DISKS.replace(
      '<!-- source: ch06.pdf | chapter-pdf-page: 3 | book-page: 249 -->',
      '<!-- source: ch06.pdf | chapter-pdf-page: 3 | full-pdf-page: 249 | book-page: 249 -->',
    )
    const api = createFakeApi({
      sources: [
        makeSource({ id: 'sysprog-book', kind: 'book', git: null, files: 3, watching: false }),
      ],
      books: { 'sysprog-book': { ...BOOK, fromPdf: true } },
      files: {
        'sysprog-book:ch06/00-front.md': bookFile('ch06/00-front.md', FRONT),
        'sysprog-book:ch06/01-disks.md': bookFile('ch06/01-disks.md', disks),
        'sysprog-book:ch06/02-structure.md': bookFile('ch06/02-structure.md', STRUCTURE),
      },
    })
    restoreApi = api.install()
    // The section opens partway down the page whose marker ends the section before it.
    window.location.hash = '#/n/default/read/sysprog-book/ch06/structure'
    const screen = await render(<App />)
    await screen.getByText('Block groups.').click()
    const actions = screen.getByRole('toolbar', { name: 'Paragraph actions' })
    await expect
      .element(actions.getByRole('button', { name: 'View PDF page 249' }))
      .toHaveTextContent('p. 249')
    await actions.getByRole('button', { name: 'View PDF page 249' }).click()
    const sheet = screen.getByRole('dialog', { name: 'PDF page 249' })
    await expect
      .element(sheet.getByRole('img', { name: 'PDF page 249' }))
      .toHaveAttribute('src', '/api/notebooks/default/books/sysprog-book/pages/249')
  })
})
