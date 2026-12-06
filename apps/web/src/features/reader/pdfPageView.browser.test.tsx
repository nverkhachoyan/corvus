import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { useFixStore } from '../../state/flags.ts'
import { createFakeApi } from '../../test/fakeApi.ts'
import { FixSheet, PageSheet } from './Flags.tsx'

/**
 * Build a minimal, spec-valid PDF 1.4 document with one page per string in `pageTexts`
 * using the standard Type1 Helvetica font so pdf.js renders both the canvas and a
 * selectable text layer without external font assets.
 */
function buildSamplePdf(pageTexts: readonly string[]): Uint8Array {
  const encoder = new TextEncoder()
  const parts: string[] = ['%PDF-1.4\n']
  const offsets: number[] = [0]
  let byteOffset = encoder.encode(parts[0] ?? '').byteLength

  const pushObj = (num: number, body: string) => {
    offsets[num] = byteOffset
    const chunk = `${num} 0 obj\n${body}\nendobj\n`
    parts.push(chunk)
    byteOffset += encoder.encode(chunk).byteLength
  }

  // Object 1: Catalog, 2: Pages, 3: Font, then (content, page) pairs starting at 4.
  const pageObjNums: number[] = []
  for (let i = 0; i < pageTexts.length; i++) {
    pageObjNums.push(4 + i * 2 + 1)
  }

  pushObj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  pushObj(
    2,
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`,
  )
  pushObj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  for (let i = 0; i < pageTexts.length; i++) {
    const text = (pageTexts[i] ?? '')
      .replaceAll('\\', '\\\\')
      .replaceAll('(', '\\(')
      .replaceAll(')', '\\)')
    const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
    const contentNum = 4 + i * 2
    const pageNum = contentNum + 1
    pushObj(
      contentNum,
      `<< /Length ${encoder.encode(stream).byteLength} >>\nstream\n${stream}\nendstream`,
    )
    pushObj(
      pageNum,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>`,
    )
  }

  const xrefOffset = byteOffset
  const totalObjs = 4 + pageTexts.length * 2
  const xrefLines = [`xref\n0 ${totalObjs}\n`, '0000000000 65535 f \n']
  for (let i = 1; i < totalObjs; i++) {
    xrefLines.push(`${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`)
  }
  parts.push(
    xrefLines.join(''),
    `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  )
  return encoder.encode(parts.join(''))
}

const SAMPLE_PDF = buildSamplePdf(['Page one introductory text', 'Page two disk platter text'])

const SECTION_TEXT = ['<!-- b:aaa111 -->', 'Plat-ters spin on the spindle.'].join('\n')

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: Outlet })
  const nbRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/n/$notebookId',
    component: () => <>{ui}</>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([nbRoute]),
    history: createMemoryHistory({ initialEntries: ['/n/default'] }),
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe('Image / PDF page view toggle', () => {
  let restoreApi: (() => void) | null = null

  beforeEach(() => {
    useFixStore.setState({ block: null })
  })

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    useFixStore.setState({ block: null })
  })

  for (const size of [
    { label: 'desktop', width: 1280, height: 800 },
    { label: 'phone', width: 390, height: 844 },
  ]) {
    it(`toggles between Image and PDF with a selectable text layer in PageSheet (${size.label})`, async () => {
      await page.viewport(size.width, size.height)
      const bookId = `page-sheet-${size.label}`
      const api = createFakeApi({
        bookPdfs: { [bookId]: SAMPLE_PDF },
      })
      restoreApi = api.install()

      const screen = await renderWithQuery(
        <PageSheet bookId={bookId} page={2} fromPdf onClose={() => {}} />,
      )

      const dialog = screen.getByRole('dialog', { name: 'PDF page 2' })
      // Image is the default: img is shown and the PDF has not been fetched yet.
      await expect.element(dialog.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
      expect(api.calls.some((c) => c.pathname.endsWith('/pdf'))).toBe(false)

      // Switch to PDF: fetches the PDF, renders page 2 canvas and selectable text layer.
      await dialog.getByRole('button', { name: 'PDF' }).click()

      await expect
        .poll(() => dialog.element().querySelector('[data-pdf-page="2"][data-rendered="true"]'), {
          timeout: 10_000,
        })
        .not.toBeNull()
      expect(api.calls.some((c) => c.pathname.endsWith(`/books/${bookId}/pdf`))).toBe(true)

      const canvas = dialog.element().querySelector('canvas.pdf-page-canvas') as HTMLCanvasElement
      expect(canvas).not.toBeNull()
      expect(canvas.width).toBeGreaterThan(0)
      expect(canvas.height).toBeGreaterThan(0)

      const textLayer = dialog.element().querySelector('.textLayer')
      expect(textLayer?.textContent).toContain('Page two disk platter text')

      // Zoom in redraws at a wider CSS size.
      const beforeWidth = canvas.getBoundingClientRect().width
      await dialog.getByRole('button', { name: 'Zoom in' }).click()
      await expect
        .poll(() => canvas.getBoundingClientRect().width, { timeout: 5_000 })
        .toBeGreaterThan(beforeWidth * 1.5)

      // Switch back to Image.
      await dialog.getByRole('button', { name: 'Image' }).click()
      await expect.element(dialog.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
    })

    it(`toggles between Image and PDF with a selectable text layer in FixSheet (${size.label})`, async () => {
      await page.viewport(size.width, size.height)
      const bookId = `fix-sheet-${size.label}`
      const api = createFakeApi({
        bookPdfs: { [bookId]: SAMPLE_PDF },
      })
      restoreApi = api.install()
      useFixStore.setState({ block: 'baaa111' })

      const screen = await renderWithQuery(
        <FixSheet
          bookId={bookId}
          chapter="ch01"
          fileText={SECTION_TEXT}
          fromPdf
          flags={[
            {
              id: 'f1',
              chapter: 'ch01',
              file: 'ch01/01-disks.md',
              block: 'baaa111',
              kind: 'hyphen',
              reason: 'check broken hyphen',
              pdfPage: 2,
              image: 'flags/ch01/page-002.png',
              status: 'open',
              stale: false,
              agentEdit: null,
            },
          ]}
        />,
      )

      const dialog = screen.getByRole('dialog', { name: 'Page 2 of the PDF' })
      await expect.element(dialog.getByRole('img', { name: 'Page 2 of the PDF' })).toBeVisible()
      await expect.element(dialog.getByRole('textbox')).toBeVisible()
      expect(api.calls.some((c) => c.pathname.endsWith('/pdf'))).toBe(false)

      // Switch to PDF view beside/above the editor.
      await dialog.getByRole('button', { name: 'PDF' }).click()

      await expect
        .poll(() => dialog.element().querySelector('[data-pdf-page="2"][data-rendered="true"]'), {
          timeout: 10_000,
        })
        .not.toBeNull()
      expect(api.calls.some((c) => c.pathname.endsWith(`/books/${bookId}/pdf`))).toBe(true)

      const canvas = dialog.element().querySelector('canvas.pdf-page-canvas') as HTMLCanvasElement
      expect(canvas.width).toBeGreaterThan(0)
      expect(canvas.height).toBeGreaterThan(0)

      const textLayer = dialog.element().querySelector('.textLayer')
      expect(textLayer?.textContent).toContain('Page two disk platter text')
      // Editor remains visible alongside the PDF.
      await expect.element(dialog.getByRole('textbox')).toBeVisible()
    })
  }
})
