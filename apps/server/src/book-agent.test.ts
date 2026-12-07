import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatProvider, CompleteInput } from '@corvus/provider-core/types'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  agentPass,
  askBlock,
  formatBlocksForSplit,
  isFatalProviderError,
  needsSectionSplits,
  outline,
  pngSize,
  proposeBookChapterSplits,
  proposeSectionSplits,
  readJobEdits,
  readJobSplits,
  replyPage,
  replySplits,
  splitJobChapters,
  validateProposedSplits,
} from './book-agent.ts'
import { listBookFlags, parseFlagsFile } from './book-flags.ts'
import {
  addBook,
  assignBlockIds,
  chapterBodyStart,
  keepHyphenFlags,
  pageSpan,
  scanBlocks,
  splicePages,
  splitLines,
} from './books.ts'
import { emptyIngestState } from './sources/books.ts'
import type { IngestJob } from './sources/index.ts'
import { openMemoryDb } from './store/index.ts'

const page = (n: number, body: string): string =>
  `<a id="book-page-${n + 10}"></a>\n<!-- source: book.pdf | full-pdf-page: ${n} | book-page: ${n + 10} -->\n\n${body}\n\n`

const CHAPTER = `# Chapter 6: Files\n\n## Disks\n\n${page(1, 'A dis-\nk is round.')}${page(2, 'A table:\n\na b\n1 2')}${page(3, 'Over all, fine.')}`

function pageText(n: number): string {
  const span = pageSpan(CHAPTER, n)
  if (!span) throw new Error(`no page ${n}`)
  return CHAPTER.slice(span.start, span.end)
}

/** A PNG header of the given size, as much as `pngSize` reads. */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(24)
  b.write('\x89PNG\r\n\x1a\n', 0, 'latin1')
  b.writeUInt32BE(width, 16)
  b.writeUInt32BE(height, 20)
  return b
}

describe('reply, image and outline helpers', () => {
  it('takes the page from a reply, or null', () => {
    expect(replyPage('Sure.\n<page>\nA disk.\n</page>\n')).toBe('A disk.')
    expect(replyPage('no page here')).toBeNull()
  })

  it('reads a PNG size and refuses what is not a PNG', () => {
    expect(pngSize(png(1275, 1650))).toEqual({ width: 1275, height: 1650 })
    expect(() => pngSize(Buffer.from('GIF89a, long enough to read'))).toThrow(/Not a PNG/)
  })

  it('outlines a chapter by its headings, without the contents', () => {
    expect(outline('# T\n\n## Contents\n\n## Disks\n\ntext\n\n### Platters\n')).toBe(
      '## Disks\n### Platters',
    )
  })
})

describe('splicePages and keepHyphenFlags', () => {
  const flag = (id: string, kind: string, line: number, reason = 'r') => ({
    id,
    chapter: '06',
    page: 1,
    pdf_page: 1,
    kind,
    reason,
    block: '',
    line,
    image: 'flags/page-001.png',
  })

  it('replaces a page only where its text is still the old text', () => {
    expect(pageText(1)).toBe('\nA dis-\nk is round.\n\n')
    const r = splicePages(CHAPTER, [
      { pdfPage: 1, oldText: pageText(1), newText: '\nA\ndisk\nis round.\n\n' },
      { pdfPage: 3, oldText: 'not there', newText: 'x' },
    ])
    expect(r.applied).toBe(1)
    expect(r.text).toContain('A\ndisk\nis round.\n\n<a id="book-page-12">')
    expect(r.edits).toEqual([{ line: 6, oldLines: 5, newLines: 6 }])
  })

  it('keeps hyphen flags inside an edit, on the block that holds their word', () => {
    const text = 'a\n\nfirst line\nthe dis-\nk word\n\nz\n'
    const edits = [{ line: 2, oldLines: 2, newLines: 4 }]
    const kept = keepHyphenFlags(
      [
        flag('h', 'hyphen', 2, 'line-end hyphen: “disk” decided'),
        flag('t', 'table', 2),
        flag('out', 'hyphen', 0),
      ],
      text,
      edits,
    )
    expect(kept.map((f) => [f.id, f.line])).toEqual([['h', 2]])
  })
})

describe('agentPass', () => {
  /**
   * Stands in for the Python tools: `render` writes page images; `agent-check` refuses a page
   * that holds "BAD" and reports whether it changed.
   */
  const FAKE = `
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const [, , cmd, ...rest] = process.argv
if (cmd === 'render') {
  const [, out, , pages] = rest
  mkdirSync(out, { recursive: true })
  const png = Buffer.alloc(24); png.write('\\x89PNG', 0, 'latin1'); png.writeUInt32BE(100, 16); png.writeUInt32BE(200, 20)
  for (const p of pages.split(',')) writeFileSync(join(out, 'page-' + p.padStart(3, '0') + '.png'), png)
  console.log('{}')
} else {
  const [job, chapter, , page, , file] = rest
  const text = readFileSync(join(job, chapter), 'utf8')
  const next = readFileSync(file, 'utf8')
  const ok = !next.includes('BAD')
  console.log(JSON.stringify({ ok, reasons: ok ? [] : ['characters added'], changed: !text.includes(next), markdown: null }))
}
`

  async function setup() {
    const folder = await tempDir('corvus-agent-')
    await mkdir(join(folder, 'chapters'))
    await mkdir(join(folder, 'pdf'))
    await writeFile(join(folder, 'chapters', '06-files.md'), CHAPTER)
    await writeFile(join(folder, 'pdf', 'book.pdf'), '%PDF-1.7\n')
    const lineOf = (s: string) => CHAPTER.slice(0, CHAPTER.indexOf(s)).split('\n').length - 1
    const flags = [
      { kind: 'hyphen', page: 1, line: lineOf('A dis-'), reason: 'line-end hyphen: “disk”' },
      { kind: 'table', page: 2, line: lineOf('a b'), reason: 'a table without rules' },
      { kind: 'heading', page: 3, line: lineOf('Over all'), reason: 'a heading level skipped' },
    ].map((f, k) => ({
      id: `f${k}`,
      chapter: '06',
      page: f.page,
      pdf_page: f.page,
      kind: f.kind,
      reason: f.reason,
      block: '',
      line: f.line,
      image: `flags/page-00${f.page}.png`,
    }))
    await writeFile(join(folder, 'flags.json'), JSON.stringify({ version: 1, flags }))
    const script = join(folder, 'fake-tools.cjs')
    await writeFile(script, FAKE)
    const job: IngestJob = {
      id: 'files-00000000',
      folder,
      pdf: { file: 'book.pdf', sha256: 'a'.repeat(64), path: join(folder, 'pdf', 'book.pdf') },
      pages: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      state: emptyIngestState('2026-12-01T00:00:00.000Z'),
    }
    return { job, extractor: { file: process.execPath, args: [script] } }
  }

  /** Answers each page by its number: 1 joins the hyphen, 2 adds a word, 3 stays as it is. */
  function provider(asked: CompleteInput[]): ChatProvider {
    return {
      id: 'fake',
      label: 'Fake',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete(input) {
        asked.push(input)
        const body = /<page>\n([\s\S]*)\n<\/page>/.exec(input.text)?.[1] ?? ''
        const text = body.includes('A dis-')
          ? body.replace('A dis-\nk is round.', 'A disk is round.')
          : body.includes('a b')
            ? body.replace('A table:', 'A BAD table:')
            : body
        return { text: `<page>\n${text}\n</page>`, model: 'fake-1', costUsd: 0.01 }
      },
    }
  }

  it('asks for flagged pages, keeps accepted ones, records every edit', async () => {
    const { job, extractor } = await setup()
    const asked: CompleteInput[] = []
    const result = await agentPass({
      job,
      provider: provider(asked),
      pages: 'flagged',
      extractor,
      now: () => '2026-12-01T00:00:00.000Z',
    })
    expect(result).toMatchObject({ pages: 3, accepted: 1, unchanged: 1 })
    expect(result.costUsd).toBeCloseTo(0.03)
    expect(result.refused).toEqual([{ chapter: 'ch06', pdfPage: 2, reason: 'characters added' }])
    const first = asked.find((a) => a.text.includes('A dis-'))
    expect(first?.text).toContain('Page image size: 100 x 200 pixels.')
    expect(first?.text).toContain('- line-end hyphen: “disk”')
    expect(first?.images?.[0]?.mediaType).toBe('image/png')

    const text = await readFile(join(job.folder, 'chapters', '06-files.md'), 'utf8')
    expect(text).toContain('A disk is round.')
    expect(text).toContain('A table:')
    // The hyphen flag stays open, the refused page keeps its flag, the unchanged page too.
    const flags = parseFlagsFile(await readFile(join(job.folder, 'flags.json'), 'utf8'))
    expect(flags.map((f) => f.kind).sort()).toEqual(['heading', 'hyphen', 'table'])
    const edits = await readJobEdits(job)
    expect(edits.map((e) => [e.pdfPage, e.status, e.model])).toEqual([
      [1, 'accepted', 'fake-1'],
      [2, 'refused', 'fake-1'],
    ])
  })

  it('leaves pages a recorded edit or a person’s fix covers', async () => {
    const { job, extractor } = await setup()
    const asked: CompleteInput[] = []
    const result = await agentPass({
      job,
      provider: provider(asked),
      pages: 'flagged',
      extractor,
      recorded: [{ chapter: 'ch06', pdfPage: 1, oldText: pageText(1), newText: 'x' }],
      fixed: [
        { chapter: 'ch06', pdfPage: 2, oldText: 'A table:' },
        { chapter: 'ch06', pdfPage: 3, oldText: 'made on the agent’s text' },
      ],
    })
    expect(result.pages).toBe(1)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.text).toContain('Over all, fine.')
  })

  async function setupFourPages() {
    const fourPageChapter = `${CHAPTER}${page(4, 'Fourth page body.')}`
    const folder = await tempDir('corvus-agent-4p-')
    await mkdir(join(folder, 'chapters'))
    await mkdir(join(folder, 'pdf'))
    await writeFile(join(folder, 'chapters', '06-files.md'), fourPageChapter)
    await writeFile(join(folder, 'pdf', 'book.pdf'), '%PDF-1.7\n')
    const lineOf = (s: string) =>
      fourPageChapter.slice(0, fourPageChapter.indexOf(s)).split('\n').length - 1
    const flags = [
      { kind: 'table', page: 1, line: lineOf('A dis-'), reason: 'table spacing' },
      { kind: 'table', page: 2, line: lineOf('a b'), reason: 'a table without rules' },
      { kind: 'heading', page: 3, line: lineOf('Over all'), reason: 'a heading level skipped' },
      { kind: 'code', page: 4, line: lineOf('Fourth page'), reason: 'code grid mismatch' },
    ].map((f, k) => ({
      id: `f${k}`,
      chapter: '06',
      page: f.page,
      pdf_page: f.page,
      kind: f.kind,
      reason: f.reason,
      block: '',
      line: f.line,
      image: `flags/page-00${f.page}.png`,
    }))
    await writeFile(join(folder, 'flags.json'), JSON.stringify({ version: 1, flags }))
    const script = join(folder, 'fake-tools.cjs')
    await writeFile(script, FAKE)
    const job: IngestJob = {
      id: 'files-4p-00000000',
      folder,
      pdf: { file: 'book.pdf', sha256: 'a'.repeat(64), path: join(folder, 'pdf', 'book.pdf') },
      pages: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      state: emptyIngestState('2026-12-01T00:00:00.000Z'),
    }
    return { job, extractor: { file: process.execPath, args: [script] } }
  }

  it('classifies fatal quota/auth errors vs transient provider errors', () => {
    expect(
      isFatalProviderError('Antigravity failed: Resource exhausted: quota exceeded (429)'),
    ).toBe(true)
    expect(isFatalProviderError('Rate limit reached for model')).toBe(true)
    expect(isFatalProviderError('Insufficient credits on account')).toBe(true)
    expect(isFatalProviderError('Credit balance is too low')).toBe(true)
    expect(isFatalProviderError('Invalid API key provided')).toBe(true)
    expect(isFatalProviderError('Login required: run gemini auth')).toBe(true)
    expect(isFatalProviderError('Out of tokens for billing period')).toBe(true)

    expect(isFatalProviderError('Grok CLI failed: process exited with code 1')).toBe(false)
    expect(isFatalProviderError('session/prompt timed out after 5000ms')).toBe(false)
    expect(isFatalProviderError('read ECONNRESET')).toBe(false)
  })

  it('aborts immediately on a fatal quota error, preserves accepted pages, and records zero fake refusals', async () => {
    const { job, extractor } = await setupFourPages()
    const askedPages: number[] = []
    const quotaProvider: ChatProvider = {
      id: 'gemini',
      label: 'Antigravity',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete(input) {
        const body = /<page>\n([\s\S]*)\n<\/page>/.exec(input.text)?.[1] ?? ''
        if (body.includes('A dis-')) {
          askedPages.push(1)
          return {
            text: `<page>\n${body.replace('A dis-\nk is round.', 'A disk is round.')}\n</page>`,
            model: 'gemini-2.5-flash',
            costUsd: 0.01,
          }
        }
        askedPages.push(2)
        throw new Error('Antigravity failed: Resource exhausted: quota exceeded (429)')
      },
    }

    const result = await agentPass({
      job,
      provider: quotaProvider,
      pages: 'flagged',
      parallel: 1,
      extractor,
      now: () => '2026-12-01T00:00:00.000Z',
    })

    // Aborted on page 2 immediately; pages 3 and 4 were never called.
    expect(askedPages).toEqual([1, 2])
    expect(result).toEqual({
      pages: 4,
      accepted: 1,
      unchanged: 0,
      refused: [],
      costUsd: 0.01,
      providerErrors: 1,
      abortedReason: expect.stringContaining('quota exceeded (429)'),
    })

    // Page 1's accepted edit is spliced into the chapter and its table flag closed.
    const chapterText = await readFile(join(job.folder, 'chapters', '06-files.md'), 'utf8')
    expect(chapterText).toContain('A disk is round.')
    const keptFlags = parseFlagsFile(await readFile(join(job.folder, 'flags.json'), 'utf8'))
    expect(keptFlags.map((f) => f.pdf_page)).toEqual([2, 3, 4])

    // edits.json contains ONLY page 1's accepted edit — zero fake refused rows!
    const edits = await readJobEdits(job)
    expect(edits).toHaveLength(1)
    expect(edits[0]).toMatchObject({ pdfPage: 1, status: 'accepted', model: 'gemini-2.5-flash' })
  })

  it('aborts remaining queue after 2 consecutive non-quota provider errors with zero fake refusals', async () => {
    const { job, extractor } = await setupFourPages()
    const askedPages: number[] = []
    const flakyProvider: ChatProvider = {
      id: 'grok',
      label: 'Grok CLI',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete(input) {
        const body = /<page>\n([\s\S]*)\n<\/page>/.exec(input.text)?.[1] ?? ''
        if (body.includes('A dis-')) {
          askedPages.push(1)
          return {
            text: `<page>\n${body.replace('A dis-\nk is round.', 'A disk is round.')}\n</page>`,
            model: 'grok-4.7',
            costUsd: 0.02,
          }
        }
        if (body.includes('a b')) {
          askedPages.push(2)
          throw new Error('Grok CLI failed: process exited with code 1')
        }
        askedPages.push(3)
        throw new Error('Grok CLI failed: session/prompt timed out after 5000ms')
      },
    }

    const result = await agentPass({
      job,
      provider: flakyProvider,
      pages: 'flagged',
      parallel: 1,
      extractor,
      now: () => '2026-12-01T00:00:00.000Z',
    })

    // Page 4 was skipped after 2 consecutive errors on pages 2 and 3.
    expect(askedPages).toEqual([1, 2, 3])
    expect(result).toEqual({
      pages: 4,
      accepted: 1,
      unchanged: 0,
      refused: [],
      costUsd: 0.02,
      providerErrors: 2,
      abortedReason: expect.stringContaining('2 consecutive provider errors'),
    })

    const chapterText = await readFile(join(job.folder, 'chapters', '06-files.md'), 'utf8')
    expect(chapterText).toContain('A disk is round.')
    const edits = await readJobEdits(job)
    expect(edits.map((e) => [e.pdfPage, e.status])).toEqual([[1, 'accepted']])
  })

  it('resets consecutive error count when a page succeeds after a single transient error', async () => {
    const { job, extractor } = await setupFourPages()
    const askedPages: number[] = []
    const transientProvider: ChatProvider = {
      id: 'gemini',
      label: 'Antigravity',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete(input) {
        const body = /<page>\n([\s\S]*)\n<\/page>/.exec(input.text)?.[1] ?? ''
        if (body.includes('A dis-')) {
          askedPages.push(1)
          throw new Error('Transient socket reset (ECONNRESET)')
        }
        if (body.includes('a b')) {
          askedPages.push(2)
          return {
            text: `<page>\n${body.replace('a b\n1 2', '| a | b |\n| - | - |\n| 1 | 2 |')}\n</page>`,
            model: 'gemini-2.5-flash',
            costUsd: 0.01,
          }
        }
        if (body.includes('Over all')) {
          askedPages.push(3)
          throw new Error('process exited with code 1')
        }
        askedPages.push(4)
        return { text: `<page>\n${body}\n</page>`, model: 'gemini-2.5-flash', costUsd: 0.01 }
      },
    }

    const result = await agentPass({
      job,
      provider: transientProvider,
      pages: 'flagged',
      parallel: 1,
      extractor,
      now: () => '2026-12-01T00:00:00.000Z',
    })

    // All 4 pages ran because page 2 reset consecutiveErrors before page 3 failed.
    expect(askedPages).toEqual([1, 2, 3, 4])
    expect(result).toEqual({
      pages: 4,
      accepted: 1,
      unchanged: 1,
      refused: [],
      costUsd: 0.02,
      providerErrors: 2,
      abortedReason: null,
    })

    const edits = await readJobEdits(job)
    expect(edits.map((e) => [e.pdfPage, e.status])).toEqual([[2, 'accepted']])
  })
})

describe('askBlock', () => {
  /** Stands in for `pdf-extract wording-check`: logs the new page, refuses one holding "BAD". */
  const FAKE = `
const { readFileSync, writeFileSync } = require('node:fs')
const [, , log, cmd, pdf, oldPath, newPath, , page] = process.argv
const next = readFileSync(newPath, 'utf8')
writeFileSync(log, JSON.stringify({ cmd, pdf, page, old: readFileSync(oldPath, 'utf8'), next }))
const ok = !next.includes('BAD')
console.log(JSON.stringify({ ok, reasons: ok ? [] : ['characters added'], changed: true, figures: 0 }))
`

  async function setup(reply: string) {
    const root = await tempDir('corvus-ask-')
    const folder = join(root, 'job')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    await mkdir(join(folder, 'flags'))
    await writeFile(join(folder, 'chapters', '06-files.md'), CHAPTER)
    await writeFile(join(folder, 'flags', 'page-001.png'), png(100, 200))
    const line = CHAPTER.slice(0, CHAPTER.indexOf('A dis-')).split('\n').length - 1
    const flag = { id: 'f1', chapter: '06', page: 1, pdf_page: 1, kind: 'hyphen', block: '' }
    await writeFile(
      join(folder, 'flags.json'),
      JSON.stringify({
        version: 1,
        flags: [{ ...flag, reason: 'unsure hyphen', line, image: 'flags/page-001.png' }],
      }),
    )
    await writeFile(join(folder, 'book.pdf'), '%PDF-1.7\n')
    const db = openMemoryDb()
    await addBook(db, {
      id: 'bk',
      notebookId: 'default',
      folder,
      chapter: '06',
      title: 'Book',
      author: 'Author',
      booksDir: join(root, 'books'),
      pdf: { file: 'book.pdf', sha256: 'a'.repeat(64), path: join(folder, 'book.pdf') },
    })
    const blockId = listBookFlags(db, 'bk')[0]?.blockId ?? ''
    const script = join(root, 'fake-check.cjs')
    await writeFile(script, FAKE)
    const log = join(root, 'log.json')
    const asked: CompleteInput[] = []
    const provider: ChatProvider = {
      id: 'fake',
      label: 'Fake',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete(input) {
        asked.push(input)
        return { text: reply, model: 'fake-1', costUsd: 0.01 }
      },
    }
    const ask = () =>
      askBlock(db, {
        bookId: 'bk',
        blockId,
        provider,
        extractor: { file: process.execPath, args: [script, log] },
      })
    return { ask, asked, log }
  }

  it('checks the page with the agent’s block in it and proposes the block', async () => {
    const { ask, asked, log } = await setup('<block>\nA disk is round.\n</block>')
    expect(await ask()).toMatchObject({
      ok: true,
      changed: true,
      text: 'A disk is round.',
      reasons: [],
    })
    expect(asked[0]?.text).toContain('<block>\nA dis-\nk is round.\n</block>')
    expect(asked[0]?.text).toContain('- unsure hyphen')
    const checked = JSON.parse(await readFile(log, 'utf8'))
    expect(checked).toMatchObject({ cmd: 'wording-check', page: '1' })
    expect(checked.pdf.endsWith(join('bk', 'original', 'book.pdf'))).toBe(true)
    expect(checked.old).toBe('\nA dis-\nk is round.\n\n')
    expect(checked.next).toBe('\nA disk is round.\n\n')
  })

  it('passes on what the check refuses, and a reply without a block', async () => {
    expect(await (await setup('<block>BAD disk</block>')).ask()).toMatchObject({
      ok: false,
      reasons: ['characters added'],
      text: 'BAD disk',
    })
    expect(await (await setup('I think it is fine.')).ask()).toMatchObject({
      ok: false,
      changed: false,
      text: 'A dis-\nk is round.',
    })
  })
})

describe('section split proposals', () => {
  const longNovel = (paragraphs = 15, wordsPerPara = 100): string => {
    const body = Array.from({ length: paragraphs }, (_, i) => {
      const filler = Array.from({ length: wordsPerPara }, (_, j) => `word${i}_${j}`).join(' ')
      return `Paragraph ${i + 1}. ${filler}.`
    }).join('\n\n')
    return `# Chapter I\n\n> Extracted from \`novel.pdf\`.\n\n${body}\n`
  }

  function fakeProvider(reply: string, asked?: CompleteInput[]): ChatProvider {
    return {
      id: 'fake',
      label: 'Fake',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete(input) {
        asked?.push(input)
        return { text: reply, model: 'fake-1', costUsd: 0.02 }
      },
    }
  }

  it('detects long chapters without ## headings via needsSectionSplits', () => {
    expect(needsSectionSplits(longNovel(15, 100))).toBe(true)
    expect(needsSectionSplits(longNovel(4, 100))).toBe(false)
    expect(needsSectionSplits(longNovel(15, 10))).toBe(false)
    expect(needsSectionSplits(`# Ch\n\n## Already Headed\n\n${longNovel(15, 100)}`)).toBe(false)
  })

  it('parses <splits> JSON and strips Markdown heading prefixes from labels', () => {
    expect(
      replySplits(
        'Here you go:\n<splits>\n[{"block":"b111111","title":"## Opening scene"},{"block":"b222222","title":"The twist"}]\n</splits>',
      ),
    ).toEqual([
      { block: 'b111111', title: 'Opening scene' },
      { block: 'b222222', title: 'The twist' },
    ])
    expect(replySplits('```json\n[{"block":"b111111","title":"Part A"}]\n```')).toEqual([
      { block: 'b111111', title: 'Part A' },
    ])
    expect(replySplits('no json here')).toBeNull()
  })

  it('validates proposed splits, dropping unknown/out-of-order ids and prepending the opening block', () => {
    const body = [{ id: 'b000001' }, { id: 'b000002' }, { id: 'b000003' }, { id: 'b000004' }]
    expect(
      validateProposedSplits(
        [
          { block: 'b999999', title: 'Bogus' },
          { block: 'b000003', title: 'Middle' },
          { block: 'b000002', title: 'Out of order' },
          { block: 'b000004', title: 'Ending' },
        ],
        body,
        'Chapter I',
      ),
    ).toEqual([
      { block: 'b000001', title: 'Chapter I' },
      { block: 'b000003', title: 'Middle' },
      { block: 'b000004', title: 'Ending' },
    ])
    expect(validateProposedSplits([{ block: 'b000001', title: 'Only one' }], body, 'Ch')).toEqual(
      [],
    )
  })

  it('formats long chapters within the character budget while keeping every block id', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => ({
      id: `b00000${i}`,
      text: `Start ${i} ${'x'.repeat(500)} End ${i}`,
    }))
    const formatted = formatBlocksForSplit(blocks, 1500)
    expect(formatted.length).toBeLessThanOrEqual(2000)
    for (const b of blocks) expect(formatted).toContain(`[${b.id}]`)
    expect(formatted).toContain('…')
  })

  it('proposes splits for a headingless chapter and refuses chapters with ## headings', async () => {
    const text = longNovel(6, 20)
    const blocks = assignBlockIds('ch01', scanBlocks(splitLines(text)))
    const body = blocks.slice(chapterBodyStart(blocks))
    const asked: CompleteInput[] = []
    const reply = `<splits>${JSON.stringify([
      { block: body[0]?.id, title: 'Opening' },
      { block: body[3]?.id, title: 'Second half' },
    ])}</splits>`
    const proposal = await proposeSectionSplits({
      chapterId: 'ch01',
      text,
      provider: fakeProvider(reply, asked),
    })
    expect(proposal).toEqual({
      splits: [
        { block: body[0]?.id, title: 'Opening' },
        { block: body[3]?.id, title: 'Second half' },
      ],
      model: 'fake-1',
      costUsd: 0.02,
    })
    expect(asked[0]?.text).toContain(`[${body[0]?.id}]`)
    expect(asked[0]?.images).toBeUndefined()

    await expect(
      proposeSectionSplits({
        chapterId: 'ch06',
        text: CHAPTER,
        provider: fakeProvider('[]'),
      }),
    ).rejects.toThrow(/already has ## headings/)
  })

  it('proposes splits for an existing book chapter and writes/reads splits.json for ingest jobs', async () => {
    const root = await tempDir('corvus-split-job-')
    const jobDir = join(root, 'job')
    await mkdir(join(jobDir, 'chapters'), { recursive: true })
    const novel = longNovel(14, 100)
    await writeFile(join(jobDir, 'chapters', '01-chapter-i.md'), novel)
    await writeFile(join(jobDir, 'chapters', '02-headed.md'), CHAPTER)
    const job: IngestJob = {
      id: 'j1',
      folder: jobDir,
      pdf: { file: 'novel.pdf', sha256: 'a'.repeat(64), path: join(jobDir, 'novel.pdf') },
      pages: null,
      createdAt: '2026-01-01T00:00:00Z',
      state: emptyIngestState('2026-01-01T00:00:00Z'),
    }

    const blocks = assignBlockIds('ch01', scanBlocks(splitLines(novel)))
    const body = blocks.slice(chapterBodyStart(blocks))
    const reply = `<splits>${JSON.stringify([
      { block: body[0]?.id, title: 'Part One' },
      { block: body[7]?.id, title: 'Part Two' },
    ])}</splits>`
    const jobResult = await splitJobChapters({
      job,
      provider: fakeProvider(reply),
    })
    expect(jobResult.costUsd).toBe(0.02)
    expect(jobResult.chapters.get('ch01')).toEqual([
      { block: body[0]?.id, title: 'Part One' },
      { block: body[7]?.id, title: 'Part Two' },
    ])
    expect(jobResult.chapters.has('ch02')).toBe(false)

    const persisted = await readJobSplits(job)
    expect(persisted.get('ch01')).toEqual(jobResult.chapters.get('ch01'))

    // Also verify proposeBookChapterSplits on an added book.
    const db = openMemoryDb()
    await addBook(db, {
      id: 'novel',
      notebookId: 'default',
      folder: jobDir,
      chapter: '01',
      title: 'Novel',
      author: 'Author',
      booksDir: join(root, 'books'),
    })
    const bookProposal = await proposeBookChapterSplits(db, {
      bookId: 'novel',
      chapter: 'ch01',
      provider: fakeProvider(reply),
    })
    expect(bookProposal.splits).toEqual([
      { block: body[0]?.id, title: 'Part One' },
      { block: body[7]?.id, title: 'Part Two' },
    ])
  })
})
