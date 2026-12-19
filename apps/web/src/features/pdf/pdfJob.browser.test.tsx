import type { BookDto } from '@corvus/shared/books'
import type { IngestExtractRequest } from '@corvus/shared/ingest'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  type FakeApi,
  makeIngestJob,
  makeProvider,
  makeSource,
} from '../../test/fakeApi.ts'

const BOOK: BookDto = {
  id: 'the-metamorphosis',
  title: 'The Metamorphosis',
  author: 'Franz Kafka',
  fromPdf: true,
  chapters: [
    {
      id: 'ch01',
      title: 'Chapter I',
      block: 'b111111',
      pages: '4–30',
      front: 'ch01/00-front.md',
      sections: [
        {
          file: 'ch01/01-chapter-i.md',
          slug: 'chapter-i',
          title: 'Chapter I',
          block: 'b222222',
          pages: '4–30',
          anchors: [],
        },
      ],
    },
  ],
}

const THREE = [
  { number: '01', title: 'Chapter I', first: 4, last: 30 },
  { number: '02', title: 'Chapter II', first: 31, last: 58 },
  { number: '03', title: 'Chapter III', first: 59, last: 87 },
]

function install(): FakeApi {
  const api = createFakeApi({
    sources: [makeSource()],
    providers: [makeProvider({ images: true })],
    books: { 'the-metamorphosis': BOOK },
    ingestJobs: [makeIngestJob()],
  })
  api.install()
  return api
}

describe('A book from a PDF', () => {
  let api: FakeApi | null = null

  afterEach(() => {
    api?.restore()
    api = null
  })

  it('sets chapters by page range, extracts, and adds the book to a new notebook', async () => {
    await page.viewport(390, 844)
    api = install()
    window.location.hash = '#/n/default/books/new/kafka-1234abcd'
    const screen = await render(<App />)

    // The outline's one junk chapter, as proposed.
    await expect
      .element(screen.getByRole('heading', { name: 'the-metamorphosis.pdf', level: 1 }))
      .toBeVisible()
    await expect.element(screen.getByText(/88 pages · chapters proposed/)).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Build book' })).toBeVisible()
    await screen.getByRole('button', { name: 'Edit chapters' }).click()
    const title1 = screen.getByRole('textbox', { name: 'Chapter 1 title' })
    await expect.element(title1).toHaveValue('CUERPO IN')

    // Three chapters by page range.
    await title1.fill('Chapter I')
    await screen.getByRole('textbox', { name: 'Chapter 1 last page' }).fill('30')
    await screen.getByRole('button', { name: 'Add a chapter' }).click()
    await expect
      .element(screen.getByRole('textbox', { name: 'Chapter 2 first page' }))
      .toHaveValue('31')
    await screen.getByRole('textbox', { name: 'Chapter 2 title' }).fill('Chapter II')
    await screen.getByRole('textbox', { name: 'Chapter 2 last page' }).fill('58')
    await screen.getByRole('button', { name: 'Add a chapter' }).click()
    await screen.getByRole('textbox', { name: 'Chapter 3 title' }).fill('Chapter III')
    await screen.getByRole('textbox', { name: 'Chapter 3 last page' }).fill('87')

    // An overlap is caught before anything is sent.
    await screen.getByRole('textbox', { name: 'Chapter 3 first page' }).fill('58')
    await screen.getByRole('button', { name: 'Extract 3 chapters' }).click()
    await expect.element(screen.getByText(/Chapters 02 and 03 share page 58/)).toBeVisible()
    expect(api.calls.some((c) => c.pathname.endsWith('/extract'))).toBe(false)
    await screen.getByRole('textbox', { name: 'Chapter 3 first page' }).fill('59')

    // The agent pass stays off unless asked for.
    await expect
      .element(screen.getByRole('checkbox', { name: /Let an agent fix the layout/ }))
      .not.toBeChecked()

    await screen.getByRole('button', { name: 'Extract 3 chapters' }).click()
    const sent = api.calls.find((c) => c.pathname.endsWith('/extract'))
    expect(sent?.body as IngestExtractRequest).toEqual({ chapters: THREE, agent: null })
    await expect.element(screen.getByText(/Starting\. You can leave this page/)).toBeVisible()

    // The server moves on; the page polls and shows the result.
    const job = api.ingestJobs[0]
    if (!job) throw new Error('no job')
    Object.assign(job, { progress: { phase: 'pages', done: 42, total: 84 } })
    await expect.element(screen.getByText(/Reading page 42 of 84/)).toBeVisible()
    Object.assign(job, {
      status: 'extracted',
      extracted: THREE,
      progress: null,
      summary: {
        chapters: THREE.map((c) => ({ number: c.number, title: c.title, blocks: 61, figures: 0 })),
        flags: 2,
        seconds: 21.6,
      },
    })
    await expect
      .element(screen.getByText('3 chapters · 183 blocks · 2 to check (22 s)'))
      .toBeVisible()

    // Add it: the title comes from the file name; a new notebook for it.
    await expect
      .element(screen.getByRole('textbox', { name: 'Title' }))
      .toHaveValue('The Metamorphosis')
    await screen.getByRole('textbox', { name: 'Author' }).fill('Franz Kafka')
    await screen.getByRole('combobox', { name: 'Notebook' }).click()
    await screen.getByRole('option', { name: 'A new notebook…' }).click()
    await screen.getByRole('textbox', { name: 'New notebook’s name' }).fill('Held out')
    await screen.getByRole('button', { name: 'Advanced' }).click()
    await expect
      .element(screen.getByRole('textbox', { name: 'Source id' }))
      .toHaveValue('the-metamorphosis')
    await screen.getByRole('button', { name: 'Add the book' }).click()

    const added = api.calls.find((c) => c.pathname.endsWith('/add'))
    expect(added?.body).toEqual({
      bookId: 'the-metamorphosis',
      title: 'The Metamorphosis',
      author: 'Franz Kafka',
      notebookName: 'Held out',
    })
    await expect.poll(() => window.location.hash).toBe('#/n/held-out/read/the-metamorphosis')
  })

  it('shows a failed job with its reason and starts it again', async () => {
    await page.viewport(390, 844)
    api = createFakeApi({
      ingestJobs: [makeIngestJob({ status: 'failed', error: 'Interrupted by a server restart' })],
    })
    api.install()
    window.location.hash = '#/n/default/books/new/kafka-1234abcd'
    const screen = await render(<App />)
    await expect.element(screen.getByText('Interrupted by a server restart')).toBeVisible()
    await screen.getByRole('button', { name: 'Extract again' }).click()
    await expect.element(screen.getByRole('button', { name: 'Cancel' })).toBeVisible()
    await screen.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(screen.getByText('Cancelled.')).toBeVisible()
  })

  it('says so when the job is gone', async () => {
    await page.viewport(390, 844)
    api = createFakeApi({ ingestJobs: [] })
    api.install()
    window.location.hash = '#/n/default/books/new/nothing-here'
    const screen = await render(<App />)
    await expect.element(screen.getByText(/isn’t waiting any more/)).toBeVisible()
  })

  it('extracts a PDF book’s chapter again from the Reader and replaces it', async () => {
    await page.viewport(390, 844)
    api = createFakeApi({
      sources: [makeSource()],
      books: { 'the-metamorphosis': BOOK },
      ingestJobs: [],
    })
    api.install()
    window.location.hash = '#/n/default/read/the-metamorphosis/ch01'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Extract this chapter again from the PDF' }).click()
    await expect
      .poll(() => window.location.hash)
      .toBe('#/n/default/books/new/the-metamorphosis-again')
    await expect
      .element(screen.getByRole('heading', { name: 'Extract chapter 01 again', level: 1 }))
      .toBeVisible()
    await expect.element(screen.getByRole('textbox', { name: 'Chapter 1 number' })).toBeDisabled()
    expect(screen.container.querySelector('.chapter-add')).toBeNull()

    await screen.getByRole('button', { name: 'Extract the chapter' }).click()
    const job = api.ingestJobs[0]
    if (!job) throw new Error('no job')
    Object.assign(job, {
      status: 'extracted',
      extracted: job.chapters,
      progress: null,
      summary: {
        chapters: [{ number: '01', title: 'Chapter 01', blocks: 61, figures: 0 }],
        flags: 0,
        seconds: 7,
      },
    })
    await screen.getByRole('button', { name: 'Replace chapter 01' }).click()
    await expect.poll(() => window.location.hash).toBe('#/n/default/read/the-metamorphosis/ch01')
  })

  it('lists PDFs waiting to be added in Add source, to open or delete', async () => {
    await page.viewport(390, 844)
    api = createFakeApi({
      ingestJobs: [
        makeIngestJob({ id: 'a-1', file: 'a.pdf', status: 'extracted', extracted: [] }),
        makeIngestJob({ id: 'b-2', file: 'b.pdf' }),
      ],
    })
    api.install()
    window.location.hash = '#/n/default/sources'
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Add source' }).click()
    await screen.getByRole('button', { name: 'Book from a PDF' }).click()
    await expect.element(screen.getByText(/Ready to add ·/)).toBeVisible()
    await screen.getByRole('button', { name: 'Delete a.pdf' }).click()
    await screen.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(screen.getByText('a.pdf')).not.toBeInTheDocument()
    expect(api.ingestJobs.map((j) => j.id)).toEqual(['b-2'])
    await screen.getByRole('button', { name: /b\.pdf Chapters to review/ }).click()
    await expect.poll(() => window.location.hash).toBe('#/n/default/books/new/b-2')
  })
})
