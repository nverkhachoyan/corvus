/**
 * The agent pass over a PDF extraction (ADR-0016). A provider that takes images gets each page
 * to fix, as its image and its extracted Markdown, and returns Markdown. The wording check
 * (`pdf-extract agent-check`) decides each page: layout may change, wording may not. An accepted
 * page goes into the job's chapter and its flags close; a refused one keeps the extractor's
 * version and its flags. Every edit is recorded in the job's `edits.json`, so `book add` can keep
 * them and replay accepted ones on a re-extraction without calling the agent again.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { type ExtractedFlag, listBookFlags, parseFlagsFile } from './book-flags.ts'
import { keepHyphenFlags, locateBlock, pageSpan, shiftFlags, splicePages } from './books.ts'
import type { ChatProvider, CompleteResult } from './providers/types.ts'
import {
  checkBookPage,
  type ExtractorCommand,
  type IngestJob,
  renderJobPages,
  runExtractorTool,
  writeJobFile,
} from './sources/index.ts'

export const AGENT_SYSTEM = `You repair the layout of one page of a book that was extracted from a PDF into Markdown. You get the printed page as an image, the chapter's heading outline, what the extractor's checks found on the page, and the extracted Markdown for that page.

Make the Markdown's layout match the printed page:

- Heading levels: follow the chapter outline. A box title or a label such as "Note" is a heading only if the book sets it like one.
- Paragraphs split or joined in the wrong place, lists and their nesting, numbered steps.
- Tables: rows, columns, the header row, cells that span columns. Use HTML (\`<table>\`, \`colspan\`) only when a cell spans columns; otherwise use a Markdown table.
- Code and terminal output: one fenced block per printed block, with line breaks and indentation exactly as printed.
- Inline code (words set in the code font) and emphasis.
- A figure that was extracted as loose text: replace that text with one line \`FIGURE: x0 y0 x1 y1\`, the figure's box in pixels of the page image, and keep its caption as it is. Only words that lie inside that box may go.

Rules:

- Never change the book's wording. Don't add, remove, reword or reorder words, numbers or punctuation. The one exception is a hyphen at a line end: join the word or keep the hyphen, whichever the word needs.
- Keep every line that starts with \`<a id=\` or \`<!--\`, and every image link, exactly as given.
- Text that isn't on the printed page must not appear; text on the page that the Markdown lacks can't be added.
- If the page is already right, return it unchanged.

Reply with the corrected Markdown between \`<page>\` and \`</page>\`, and nothing else.`

export const BLOCK_SYSTEM = `You repair the layout of one block of a book page that was extracted from a PDF into Markdown. You get the printed page as an image, the extracted Markdown of the whole page, what the extractor's checks found in the block, and the block itself.

Make the block's layout match the printed page: heading level, paragraphs split or joined, lists, table rows and columns, code and terminal output (line breaks and indentation exactly as printed), inline code and emphasis.

Rules:

- Never change the book's wording. Don't add, remove, reword or reorder words, numbers or punctuation. The one exception is a hyphen at a line end: join the word or keep the hyphen, whichever the word needs.
- Change only this block. Text that isn't in the block must not appear in it.
- If the block is already right, return it unchanged.

Reply with the corrected block between \`<block>\` and \`</block>\`, and nothing else.`

export type AgentEdit = {
  chapter: string
  pdfPage: number
  provider: string
  model: string | null
  status: 'accepted' | 'refused'
  reason: string | null
  oldText: string
  newText: string
  costUsd: number | null
  at: string
}

const editSchema = z.object({
  chapter: z.string(),
  pdfPage: z.number().int().positive(),
  provider: z.string(),
  model: z.string().nullable(),
  status: z.enum(['accepted', 'refused']),
  reason: z.string().nullable(),
  oldText: z.string(),
  newText: z.string(),
  costUsd: z.number().nullable(),
  at: z.string(),
})

/** The edits an agent pass recorded in a job; none when it had no pass. */
export async function readJobEdits(job: IngestJob): Promise<AgentEdit[]> {
  let text: string
  try {
    text = await readFile(join(job.folder, 'edits.json'), 'utf8')
  } catch {
    return []
  }
  return z.object({ edits: z.array(editSchema) }).parse(JSON.parse(text)).edits
}

const verdictSchema = z.object({
  ok: z.boolean(),
  reasons: z.array(z.string()),
  changed: z.boolean(),
  markdown: z.string().nullable(),
})

/** The `## ` and deeper headings of a chapter, as the outline the agent follows. */
export function outline(chapterText: string): string {
  return chapterText
    .split('\n')
    .filter((l) => /^#{2,6} /.test(l) && !/^## +contents\s*$/i.test(l))
    .join('\n')
}

/** Width and height of a PNG, from its header. */
export function pngSize(data: Uint8Array): { width: number; height: number } {
  const view = Buffer.from(data)
  if (view.length < 24 || view.toString('latin1', 1, 4) !== 'PNG') throw new Error('Not a PNG')
  return { width: view.readUInt32BE(16), height: view.readUInt32BE(20) }
}

/** The Markdown between `<page>` and `</page>` in a reply, or null. */
export function replyPage(reply: string): string | null {
  const m = /<page>\n?([\s\S]*?)\n?<\/page>/.exec(reply)
  return m?.[1] ?? null
}

export type AgentPassResult = {
  pages: number
  accepted: number
  unchanged: number
  refused: { chapter: string; pdfPage: number; reason: string }[]
  costUsd: number
  providerErrors?: number
  abortedReason?: string | null
}

const MAX_CONSECUTIVE_PROVIDER_ERRORS = 2

const FATAL_PROVIDER_ERROR_RE =
  /\bquota\b|\brate[-_ ]limit|\b429\b|too many requests|resource[-_ ]exhausted|insufficient[-_ ](?:credits?|funds?|quota)|credit balance|out of credits|\bunauthorized\b|\bunauthenticated\b|\bauthentication\b|\bapi[-_ ]?key\b|\blogin required\b|\bnot logged in\b|\bplease log ?in\b|\bauth[-_ ]?required\b|\bbilling\b|payment required|\bout of tokens\b|\busage limit\b|\bhit your limit\b|(?:http|status|code|error)\s*(?:401|402|403)\b/i

/** Recognizable quota, rate-limit, billing, or authentication errors that won't clear on retry. */
export function isFatalProviderError(message: string): boolean {
  return FATAL_PROVIDER_ERROR_RE.test(message)
}

/** A recorded accepted edit for a page whose extracted text is the same: replayed, not asked. */
export type RecordedEdit = { chapter: string; pdfPage: number; oldText: string; newText: string }

/**
 * Runs the pass over a job: its flagged pages, or every page. Pages a recorded edit covers are
 * left for `book add` to replay, and so are pages where a person's fix (`fixed`) was made on the
 * extractor's text: the page keeps that text, so the fix replays onto it.
 */
export async function agentPass(input: {
  job: IngestJob
  provider: ChatProvider
  model?: string
  pages: 'flagged' | 'all'
  recorded?: readonly RecordedEdit[]
  fixed?: readonly { chapter: string; pdfPage: number | null; oldText: string }[]
  extractor?: ExtractorCommand
  parallel?: number
  onPage?: (done: number, total: number) => void
  /** Stops the pass between pages; it then throws and writes nothing to the job. */
  signal?: AbortSignal
  now?: () => string
}): Promise<AgentPassResult> {
  const { job, provider } = input
  const complete = provider.complete?.bind(provider)
  if (!complete) throw new Error(`${provider.label} can't take page images`)
  const flags = parseFlagsFile(await readFile(join(job.folder, 'flags.json'), 'utf8'))
  const chapterFiles = await chapterFilesOf(job)
  const now = input.now ?? (() => new Date().toISOString())

  type Task = { chapter: string; file: string; page: number; oldText: string; notes: string[] }
  const tasks: Task[] = []
  const texts = new Map<string, string>()
  for (const [chapter, file] of chapterFiles) {
    const text = await readFile(join(job.folder, file), 'utf8')
    texts.set(chapter, text)
    const pages =
      input.pages === 'all'
        ? [...text.matchAll(/full-pdf-page: (\d+)/g)].map((m) => Number(m[1]))
        : [...new Set(flags.filter((f) => `ch${f.chapter}` === chapter).map((f) => f.pdf_page))]
    for (const page of pages.sort((a, b) => a - b)) {
      const span = pageSpan(text, page)
      if (!span) continue
      const oldText = text.slice(span.start, span.end)
      if (!oldText.trim()) continue
      if (
        input.recorded?.some(
          (r) => r.chapter === chapter && r.pdfPage === page && r.oldText === oldText,
        ) ||
        input.fixed?.some(
          (f) => f.chapter === chapter && f.pdfPage === page && oldText.includes(f.oldText),
        )
      ) {
        continue
      }
      const notes = flags
        .filter((f) => `ch${f.chapter}` === chapter && f.pdf_page === page)
        .map((f) => f.reason)
      tasks.push({ chapter, file, page, oldText, notes })
    }
  }
  await renderJobPages(job, [...new Set(tasks.map((t) => t.page))], input.extractor)

  const edits: AgentEdit[] = []
  let done = 0
  let unchanged = 0
  let costUsd = 0
  let providerErrors = 0
  let consecutiveErrors = 0
  let abortedReason: string | null = null
  const queue = [...tasks]

  const run = async (task: Task): Promise<void> => {
    try {
      const image = await readFile(
        join(job.folder, 'pages', `page-${String(task.page).padStart(3, '0')}.png`),
      )
      const size = pngSize(image)
      const text = [
        'Chapter outline:',
        '',
        outline(texts.get(task.chapter) ?? ''),
        '',
        `Page image size: ${size.width} x ${size.height} pixels.`,
        '',
        task.notes.length > 0
          ? `The extractor's checks found on this page:\n${task.notes.map((n) => `- ${n}`).join('\n')}`
          : "The extractor's checks found nothing on this page.",
        '',
        'Extracted Markdown for this page:',
        '',
        `<page>\n${task.oldText}\n</page>`,
      ].join('\n')
      const base = {
        chapter: task.chapter,
        pdfPage: task.page,
        provider: provider.id,
        oldText: task.oldText,
      }
      let reply: CompleteResult
      try {
        reply = await complete({
          system: AGENT_SYSTEM,
          text,
          images: [{ mediaType: 'image/png', data: image }],
          model: input.model,
          signal: input.signal,
        })
      } catch (err) {
        if (input.signal?.aborted) return
        const reason = err instanceof Error ? err.message : String(err)
        providerErrors++
        consecutiveErrors++
        if (isFatalProviderError(reason)) {
          abortedReason ??= `Stopped on ${task.chapter} p${task.page}: ${reason}`
          queue.length = 0
        } else if (consecutiveErrors >= MAX_CONSECUTIVE_PROVIDER_ERRORS) {
          abortedReason ??= `Stopped after ${consecutiveErrors} consecutive provider errors (last on ${task.chapter} p${task.page}: ${reason})`
          queue.length = 0
        }
        return
      }
      consecutiveErrors = 0
      costUsd += reply.costUsd ?? 0
      const page = replyPage(reply.text)
      if (page === null) {
        edits.push({
          ...base,
          model: reply.model,
          status: 'refused',
          reason: 'no <page> in the reply',
          newText: reply.text,
          costUsd: reply.costUsd,
          at: now(),
        })
        return
      }
      // The reply drops the page's leading and trailing blank lines; keep the extractor's.
      const lead = /^\n*/.exec(task.oldText)?.[0] ?? ''
      const trail = /\n*$/.exec(task.oldText)?.[0] ?? ''
      const candidate = `${lead}${page.replace(/^\n+|\n+$/g, '')}${trail}`
      const name = `agent/${task.chapter}-page-${String(task.page).padStart(3, '0')}.md`
      const path = await writeJobFile(job, name, candidate)
      const verdict = verdictSchema.parse(
        await runExtractorTool(
          ['agent-check', job.folder, task.file, '--page', String(task.page), '--new', path],
          input.extractor,
        ),
      )
      if (!verdict.changed) {
        unchanged++
        return
      }
      edits.push({
        ...base,
        model: reply.model,
        status: verdict.ok ? 'accepted' : 'refused',
        reason: verdict.ok ? null : verdict.reasons.join('; '),
        newText: verdict.markdown ?? candidate,
        costUsd: reply.costUsd,
        at: now(),
      })
    } finally {
      done++
      input.onPage?.(done, tasks.length)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(input.parallel ?? 3, queue.length) }, async () => {
      for (let task = queue.shift(); task; task = queue.shift()) {
        if (input.signal?.aborted || abortedReason !== null) return
        await run(task)
      }
    }),
  )
  if (input.signal?.aborted) throw new Error('Cancelled')

  // Accepted pages go into their chapters; flags on them close, the rest move with the lines.
  // A line-end hyphen is wording, which the agent can't settle either: its flag stays open.
  edits.sort((a, b) => a.chapter.localeCompare(b.chapter) || a.pdfPage - b.pdfPage)
  let kept: ExtractedFlag[] = flags
  for (const [chapter, file] of chapterFiles) {
    const accepted = edits.filter((e) => e.chapter === chapter && e.status === 'accepted')
    if (accepted.length === 0) continue
    const spliced = splicePages(texts.get(chapter) ?? '', accepted)
    await writeJobFile(job, file, spliced.text)
    const mine = kept.filter((f) => `ch${f.chapter}` === chapter)
    kept = [
      ...kept.filter((f) => `ch${f.chapter}` !== chapter),
      ...shiftFlags(mine, spliced.edits),
      ...keepHyphenFlags(mine, spliced.text, spliced.edits),
    ]
  }
  await writeJobFile(job, 'flags.json', `${JSON.stringify({ version: 1, flags: kept }, null, 1)}\n`)
  const previous = await readJobEdits(job)
  await writeJobFile(
    job,
    'edits.json',
    `${JSON.stringify({ edits: [...previous, ...edits] }, null, 1)}\n`,
  )

  const accepted = edits.filter((e) => e.status === 'accepted').length
  return {
    pages: tasks.length,
    accepted,
    unchanged,
    refused: edits
      .filter((e) => e.status === 'refused')
      .map((e) => ({ chapter: e.chapter, pdfPage: e.pdfPage, reason: e.reason ?? '' })),
    costUsd,
    providerErrors,
    abortedReason,
  }
}

export type BlockAnswer = {
  /** The wording check passed. */
  ok: boolean
  reasons: string[]
  changed: boolean
  /** The agent's block; the block as it is when the reply had none. */
  text: string
  model: string | null
  costUsd: number | null
}

/**
 * Asks the agent to redo one block of a book from a PDF, from the fix view. The answer is a
 * proposal for the person to save as their fix: the wording check runs on the page with the
 * new block in it, and nothing is written.
 */
export async function askBlock(
  db: DatabaseSync,
  input: {
    bookId: string
    blockId: string
    provider: ChatProvider
    model?: string
    extractor?: ExtractorCommand
  },
): Promise<BlockAnswer> {
  const complete = input.provider.complete?.bind(input.provider)
  if (!complete) throw new Error(`${input.provider.label} can't take page images`)
  const place = await locateBlock(db, input.bookId, input.blockId)
  const origin = place.meta.origin
  if (origin?.kind !== 'pdf' || !origin.file) throw new Error("This book wasn't added from a PDF")
  const page = place.page
  const span = page === null ? null : pageSpan(place.original, page)
  const end = place.at + place.oldText.length
  if (page === null || !span || place.at < span.start || end > span.end) {
    throw new Error('The block isn’t on one page of the PDF')
  }
  const imagePath = `flags/${place.chapter.id}/page-${String(page).padStart(3, '0')}.png`
  const file = place.files.find((f) => f.path === imagePath)
  if (!file) throw new Error(`No image of page ${page} in the book`)
  const image = Buffer.from(file.data)
  const flags = listBookFlags(db, input.bookId, { chapter: place.chapter.id })
  const notes = flags
    .filter((f) => f.blockId === input.blockId && f.status === 'open')
    .map((f) => f.reason)
  const pageText = place.original.slice(span.start, span.end)
  const size = pngSize(image)
  const reply = await complete({
    system: BLOCK_SYSTEM,
    text: [
      `Page image size: ${size.width} x ${size.height} pixels.`,
      '',
      'Extracted Markdown for the whole page:',
      '',
      `<page>\n${pageText}\n</page>`,
      '',
      notes.length > 0
        ? `The extractor's checks found in the block:\n${notes.map((n) => `- ${n}`).join('\n')}`
        : "The extractor's checks found nothing in the block.",
      '',
      'The block:',
      '',
      `<block>\n${place.oldText}\n</block>`,
    ].join('\n'),
    images: [{ mediaType: 'image/png', data: image }],
    model: input.model,
  })
  const answer = { model: reply.model, costUsd: reply.costUsd }
  const block = /<block>\n?([\s\S]*?)\n?<\/block>/.exec(reply.text)?.[1]?.replace(/^\n+|\s+$/g, '')
  if (block === undefined || block === '') {
    return {
      ...answer,
      ok: false,
      reasons: ['no block in the reply'],
      changed: false,
      text: place.oldText,
    }
  }
  if (block === place.oldText) {
    return { ...answer, ok: true, reasons: [], changed: false, text: block }
  }
  const newPage =
    place.original.slice(span.start, place.at) + block + place.original.slice(end, span.end)
  const verdict = await checkBookPage({
    bookRoot: place.rootPath,
    pdfFile: origin.file,
    page,
    oldText: pageText,
    newText: newPage,
    spacingFree: flags.some((f) => f.kind === 'code' && f.pdfPage === page),
    extractor: input.extractor,
  })
  const reasons =
    verdict.figures > 0
      ? [...verdict.reasons, 'a figure box, which a block can’t take']
      : verdict.reasons
  return { ...answer, ok: reasons.length === 0, reasons, changed: true, text: block }
}

async function chapterFilesOf(job: IngestJob): Promise<[string, string][]> {
  const names = (await readdir(join(job.folder, 'chapters')))
    .filter((n) => /^\d{2}-.*\.md$/.test(n))
    .sort()
  return names.map((n) => [`ch${n.slice(0, 2)}`, `chapters/${n}`])
}
