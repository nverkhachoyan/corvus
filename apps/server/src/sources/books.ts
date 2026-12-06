/**
 * Books Corvus keeps: a chapter transcription split into sections, under
 * `<data dir>/books/<id>/`. Besides uploads.ts, this is the one
 * module allowed to write inside a source root, and only there. A new book is written whole:
 * into a temporary folder first, then renamed into place, so a failed write never leaves half a
 * book behind. A chapter added to a book that exists is written in place, file by file.
 *
 * It also owns `<data dir>/ingest/`: one folder per PDF extraction, which the
 * extractor writes in the transcription layout `book add` reads.
 */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { MAX_PDF_BYTES } from '@corvus/shared/ingest'
import { z } from 'zod'
import { DEFAULT_MAX_FILE_BYTES } from './files.ts'
import { createFolderSource } from './folder.ts'
import { resolveInside } from './paths.ts'
import type { Role, Source, SourceConfig } from './types.ts'

/** A file in a book, by its path inside the book (`/` separators). Figures are bytes. */
export type BookFile = { path: string; data: string | Uint8Array }

/** The reading copy is reference text; nothing else in a book is indexed. */
export const BOOK_ROLES: { glob: string; role: Role }[] = [{ glob: 'ch*/*.md', role: 'reference' }]

/**
 * The metadata, the byte copies of the transcription and the page images of flags stay out of
 * the index and the rail.
 */
export const BOOK_IGNORE: readonly string[] = ['book.yaml', 'original/**', 'flags/**', 'pages/**']

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Where books live inside Corvus's data dir. */
export function booksDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'books')
}

/** Problems with a book's files, one per line; empty when they can be written. */
export function checkBookFiles(files: readonly BookFile[]): string[] {
  const errors: string[] = []
  if (!files.some((f) => f.path === 'book.yaml')) errors.push('A book needs a book.yaml')
  const seen = new Set<string>()
  for (const file of files) {
    if (!file.path.split('/').every((s) => SEGMENT.test(s))) {
      errors.push(`Invalid file path: ${file.path}`)
    }
    if (seen.has(file.path)) errors.push(`Duplicate file: ${file.path}`)
    seen.add(file.path)
    if (typeof file.data === 'string') {
      if (Buffer.byteLength(file.data, 'utf8') > DEFAULT_MAX_FILE_BYTES) {
        errors.push(`${file.path} is larger than ${DEFAULT_MAX_FILE_BYTES / 1024} KB`)
      }
      if (file.data.includes('\0')) errors.push(`${file.path} looks like a binary file`)
    }
  }
  return errors
}

/**
 * Writes a book's files and returns its folder, the source's root. Without `replace` it fails if
 * the book exists; with it, the old folder is swapped out only once the new one is complete.
 */
export async function writeBook(
  booksDir: string,
  id: string,
  files: readonly BookFile[],
  opts: { replace?: boolean } = {},
): Promise<string> {
  const errors = checkBookFiles(files)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  const dir = resolve(booksDir)
  const root = join(dir, id)
  assertBookRoot(booksDir, root)
  await mkdir(dir, { recursive: true })

  const staging = join(dir, `.staging-${id}-${randomUUID()}`)
  await mkdir(staging)
  try {
    for (const file of files) {
      const target = join(staging, ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, file.data, { flag: 'wx' })
    }
    let previous: string | null = null
    try {
      await rename(staging, root)
    } catch (err) {
      if (!isExistsError(err)) throw err
      if (!opts.replace) throw new Error(`A book folder already exists for ${id}`)
      previous = join(dir, `.previous-${id}-${randomUUID()}`)
      await rename(root, previous)
      await rename(staging, root)
    }
    if (previous) await rm(previous, { recursive: true, force: true })
  } catch (err) {
    await rm(staging, { recursive: true, force: true })
    throw err
  }
  return root
}

/**
 * Writes files into a book that already exists, then removes `remove`. Each file is staged as a
 * dot-file in its own directory and renamed into place, so a reader never sees half a file.
 * `book.yaml` is never removed. Nothing is removed that this call also writes.
 */
export async function writeBookChapter(
  booksDir: string,
  id: string,
  files: readonly BookFile[],
  remove: readonly string[] = [],
): Promise<string> {
  const errors = checkBookFiles(files)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  const root = join(resolve(booksDir), id)
  assertBookRoot(booksDir, root)
  try {
    await stat(root)
  } catch {
    throw new Error(`No book folder for ${id}`)
  }
  const writing = new Set(files.map((file) => file.path))
  const dropping: string[] = []
  for (const path of remove) {
    if (path === 'book.yaml') throw new Error('book.yaml stays with the book')
    if (!path.split('/').every((segment) => SEGMENT.test(segment))) {
      throw new Error(`Invalid file path: ${path}`)
    }
    if (!writing.has(path)) dropping.push(path)
  }
  const staged: { tmp: string; target: string }[] = []
  try {
    for (const file of files) {
      const target = join(root, ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      const tmp = join(dirname(target), `.tmp-${randomUUID()}`)
      await writeFile(tmp, file.data, { flag: 'wx' })
      staged.push({ tmp, target })
    }
    for (const item of staged) {
      await rename(item.tmp, item.target)
      item.tmp = ''
    }
    for (const path of dropping) {
      await rm(join(root, ...path.split('/')), { force: true })
    }
  } catch (err) {
    await Promise.all(
      staged.filter((item) => item.tmp).map((item) => rm(item.tmp, { force: true })),
    )
    throw err
  }
  return root
}

/** Deletes a book's folder. Refuses anything that isn't directly under `booksDir`. */
export async function removeBook(booksDir: string, root: string): Promise<void> {
  assertBookRoot(booksDir, root)
  await rm(resolve(root), { recursive: true, force: true })
}

function assertBookRoot(booksDir: string, root: string): void {
  const resolved = resolve(root)
  if (dirname(resolved) !== resolve(booksDir) || basename(resolved).startsWith('.')) {
    throw new Error(`Not a book folder: ${root}`)
  }
}

function isExistsError(err: unknown): boolean {
  // rename onto a non-empty folder fails with ENOTEMPTY on Linux and EEXIST elsewhere.
  return (
    err instanceof Error && 'code' in err && (err.code === 'ENOTEMPTY' || err.code === 'EEXIST')
  )
}

/** A book: its folder read like a folder source, with fixed roles and its metadata unindexed. */
export function createBookSource(id: string, root: string, config: SourceConfig = {}): Source {
  const ignore = [...BOOK_IGNORE, ...(config.ignore ?? [])]
  return {
    ...createFolderSource(
      id,
      root,
      { ...config, ignore, roles: BOOK_ROLES },
      { readOnlyListed: false },
    ),
    kind: 'book',
  }
}

const FIGURE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
}

/** A figure of a book, from its `assets/` folder, or a flag's page image from `flags/`. */
export async function readBookFigure(
  root: string,
  path: string,
): Promise<{ data: Buffer; type: string }> {
  const segments = path.split('/')
  const ext = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  const type = FIGURE_TYPES[ext]
  const folder = segments[0]
  if (
    (folder !== 'assets' && folder !== 'flags') ||
    !segments.every((s) => SEGMENT.test(s)) ||
    !type
  ) {
    throw new Error(`Not a figure of this book: ${path}`)
  }
  return { data: await readFile(await resolveInside(root, path)), type }
}

/**
 * Every file of a book as it is on disk, figures and metadata included, so a chapter can be
 * added or replaced while the rest of the book is written back unchanged.
 */
export async function readBookFiles(root: string): Promise<BookFile[]> {
  const files: BookFile[] = []
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (prefix === '' && entry.name === 'pages') continue
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, path)
      else if (entry.isFile()) files.push({ path, data: await readFile(full) })
    }
  }
  await walk(resolve(root), '')
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** Every file path in a book, page-image cache left out. Dot-files are skipped. */
export async function listBookPaths(root: string): Promise<string[]> {
  const paths: string[] = []
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (prefix === '' && entry.name === 'pages') continue
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, path)
      else if (entry.isFile()) paths.push(path)
    }
  }
  await walk(resolve(root), '')
  return paths.sort()
}

/** The PDF a book was added from, as the byte copy in its `original/`. */
export async function readBookPdf(root: string, pdfFile: string): Promise<Buffer> {
  if (!SEGMENT.test(pdfFile)) throw new Error(`Invalid PDF name: ${pdfFile}`)
  return readFile(await resolveInside(root, `original/${pdfFile}`))
}

/** Size in bytes of the PDF a book was added from. */
export async function statBookPdf(root: string, pdfFile: string): Promise<{ size: number }> {
  if (!SEGMENT.test(pdfFile)) throw new Error(`Invalid PDF name: ${pdfFile}`)
  const info = await stat(await resolveInside(root, `original/${pdfFile}`))
  if (!info.isFile()) throw new Error(`Not a PDF file: ${pdfFile}`)
  return { size: info.size }
}

/** Inclusive byte slice `[start, end]` of the PDF a book was added from. */
export async function readBookPdfRange(
  root: string,
  pdfFile: string,
  start: number,
  end: number,
): Promise<Uint8Array> {
  if (!SEGMENT.test(pdfFile)) throw new Error(`Invalid PDF name: ${pdfFile}`)
  const length = end - start + 1
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || length <= 0) {
    throw new Error(`Invalid byte range: ${start}-${end}`)
  }
  const handle = await open(await resolveInside(root, `original/${pdfFile}`), 'r')
  try {
    const buf = new Uint8Array(length)
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await handle.read(buf, offset, length - offset, start + offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    return offset === length ? buf : buf.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

/**
 * One page of the PDF kept in `original/`, rendered on demand and cached under `pages/`.
 * An empty cache file is rendered again. The extractor's error (a page the PDF hasn't) throws.
 */
export async function renderBookPage(
  root: string,
  pdfFile: string,
  page: number,
  extractor?: ExtractorCommand,
): Promise<Buffer> {
  if (!Number.isInteger(page) || page < 1) throw new Error(`No page ${page}`)
  if (!SEGMENT.test(pdfFile)) throw new Error(`Invalid PDF name: ${pdfFile}`)
  const name = `page-${String(page).padStart(3, '0')}.png`
  const file = join(resolve(root), 'pages', name)
  const cached = await readFile(file).catch(() => null)
  if (cached && cached.length > 0) return cached
  if (cached) await rm(file, { force: true })
  await runExtractorTool(
    [
      'render',
      join(resolve(root), 'original', pdfFile),
      join(resolve(root), 'pages'),
      '--pages',
      String(page),
    ],
    extractor,
  )
  const data = await readFile(file)
  if (data.length === 0) throw new Error(`No page ${page}`)
  return data
}

// ---------------------------------------------------------------------------------------------
// PDF extraction jobs

const execFileAsync = promisify(execFile)

/** The Python extractor's project, run with `uv run --project`. */
export const PDF_EXTRACTOR_DIR = fileURLToPath(
  new URL('../../../../tools/pdf-extract', import.meta.url),
)

/** Where extraction jobs live inside Corvus's data dir. */
export function ingestDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'ingest')
}

/** The PDF a job was extracted from: its name, hash and Corvus's copy in the job folder. */
export type IngestPdf = { file: string; sha256: string; path: string }

export type IngestJob = {
  id: string
  /** The job folder: `chapters/`, `assets/`, `extract.json`, `flags.json`, `flags/`. */
  folder: string
  pdf: IngestPdf
  pages: string | null
  createdAt: string
  /** Where the job is. A job the CLI made reads as extracted. */
  state: IngestState
}

const summarySchema = z.object({
  chapters: z.array(
    z.object({
      number: z.string(),
      title: z.string(),
      file: z.string(),
      blocks: z.number(),
      figures: z.number(),
    }),
  ),
  pages: z.number(),
  flags: z.number(),
  seconds: z.number(),
})

/** What the extractor prints when it's done. */
export type ExtractSummary = z.infer<typeof summarySchema>

const chapterSchema = z.object({
  number: z.string().regex(/^\d{2}$/),
  title: z.string().max(200),
  first: z.number().int().min(1),
  last: z.number().int().min(1),
})

const stateSchema = z.object({
  status: z.enum(['ready', 'extracting', 'extracted', 'failed']),
  pageCount: z.number().int().min(0),
  outline: z.boolean(),
  /** PDF document info. Absent on a job written before metadata was kept. */
  pdfTitle: z.string().nullable().optional(),
  pdfAuthor: z.string().nullable().optional(),
  chapters: z.array(chapterSchema),
  extracted: z.array(chapterSchema).nullable(),
  agent: z
    .object({
      provider: z.string().min(1),
      model: z.string().nullable(),
      pages: z.enum(['flagged', 'all']),
    })
    .nullable(),
  summary: summarySchema.nullable(),
  agentSummary: z
    .object({
      pages: z.number(),
      accepted: z.number(),
      unchanged: z.number(),
      refused: z.number(),
      costUsd: z.number(),
    })
    .nullable(),
  error: z.string().nullable(),
  target: z
    .object({
      book: z.string().min(1),
      chapter: z.string().regex(/^\d{2}$/),
      notebookId: z.string().nullable(),
    })
    .nullable(),
  updatedAt: z.string(),
})

/** A job's state in its `job.json`; `sources/books.ts` is its only writer. */
export type IngestState = z.infer<typeof stateSchema>

const jobSchema = z.object({
  pdf: z.object({ file: z.string().regex(SEGMENT), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  pages: z.string().nullable(),
  createdAt: z.string(),
  state: stateSchema.optional(),
})

/** The command that runs the extractor: `uv run …` unless CORVUS_PDF_EXTRACT names another. */
export type ExtractorCommand = { file: string; args: string[] }

export function defaultExtractor(env: NodeJS.ProcessEnv = process.env): ExtractorCommand {
  const custom = env.CORVUS_PDF_EXTRACT
  if (custom) return { file: custom, args: [] }
  return { file: 'uv', args: ['run', '--quiet', '--project', PDF_EXTRACTOR_DIR, 'pdf-extract'] }
}

const JOB = /^[a-z0-9][a-z0-9-]{0,80}$/

function jobFolder(dataDir: string, id: string): string {
  if (!JOB.test(id)) throw new Error(`Not an extraction job: ${id}`)
  return join(ingestDirFor(dataDir), id)
}

/** The largest PDF a job takes from an upload. */
export { MAX_PDF_BYTES }

/** Checks the bytes are a PDF and makes a job folder holding Corvus's copy. */
async function newJobFolder(
  dataDir: string,
  name: string,
  bytes: Uint8Array,
): Promise<{ id: string; folder: string; pdf: IngestPdf }> {
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') {
    throw new Error(`Not a PDF: ${name}`)
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const stem = basename(name.replaceAll('\\', '/'))
    .replace(/\.pdf$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const id = `${stem.slice(0, 40).replace(/-+$/, '') || 'pdf'}-${randomUUID().slice(0, 8)}`
  const folder = jobFolder(dataDir, id)
  await mkdir(folder, { recursive: true })
  const plain = basename(name.replaceAll('\\', '/'))
  const file = SEGMENT.test(plain) && /\.pdf$/i.test(plain) ? plain : `${stem || 'book'}.pdf`
  const copy = join(folder, 'pdf', file)
  await mkdir(dirname(copy))
  await writeFile(copy, bytes, { flag: 'wx' })
  return { id, folder, pdf: { file, sha256, path: copy } }
}

/**
 * Extracts a PDF into a new job folder under `<data dir>/ingest/` (the CLI's `book extract`).
 * The PDF is only read; the job keeps its own copy, which `book add` puts in the book's
 * `original/`. A failed run leaves no job.
 */
export async function extractPdf(input: {
  dataDir: string
  pdf: string
  pages?: string
  chapter?: string
  title?: string
  extractor?: ExtractorCommand
}): Promise<{ job: IngestJob; summary: ExtractSummary }> {
  const pdfPath = resolve(input.pdf)
  if (!(await stat(pdfPath)).isFile()) throw new Error(`Not a file: ${input.pdf}`)
  const bytes = await readFile(pdfPath)
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-')
    throw new Error(`Not a PDF: ${input.pdf}`)
  const { id, folder, pdf } = await newJobFolder(input.dataDir, basename(pdfPath), bytes)
  try {
    const args = ['extract', pdf.path, folder]
    if (input.pages) args.push('--pages', input.pages)
    if (input.chapter) args.push('--chapter', input.chapter)
    if (input.title) args.push('--title', input.title)
    const summary = parseSummary(await runExtractor(input.extractor ?? defaultExtractor(), args))
    const createdAt = new Date().toISOString()
    const chapters = await chaptersOfFolder(folder, summary)
    const state: IngestState = {
      ...emptyIngestState(createdAt),
      status: 'extracted',
      pageCount: await pageCountOf(folder),
      chapters,
      extracted: chapters,
      summary,
    }
    const job: IngestJob = { id, folder, pdf, pages: input.pages ?? null, createdAt, state }
    await writeJobJson(job)
    return { job, summary }
  } catch (err) {
    await rm(folder, { recursive: true, force: true })
    throw err
  }
}

/** A job state before anything has happened to it. */
export function emptyIngestState(at: string): IngestState {
  return {
    status: 'ready',
    pageCount: 0,
    outline: false,
    pdfTitle: null,
    pdfAuthor: null,
    chapters: [],
    extracted: null,
    agent: null,
    summary: null,
    agentSummary: null,
    error: null,
    target: null,
    updatedAt: at,
  }
}

const outlineSchema = z.object({
  pages: z.number().int().min(1),
  outline: z.boolean(),
  title: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  chapters: z.array(chapterSchema),
})

/**
 * A job from an uploaded PDF, ready for its chapters to be reviewed: the extractor's
 * `outline` proposes them without reading the pages. A PDF it can't open leaves no job.
 */
export async function createIngestJob(input: {
  dataDir: string
  name: string
  bytes: Uint8Array
  target?: IngestState['target']
  extractor?: ExtractorCommand
}): Promise<IngestJob> {
  if (input.bytes.byteLength > MAX_PDF_BYTES) {
    throw new Error(`${input.name} is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB`)
  }
  const { id, folder, pdf } = await newJobFolder(input.dataDir, input.name, input.bytes)
  try {
    const out = outlineSchema.parse(
      JSON.parse(
        lastLine(await runExtractor(input.extractor ?? defaultExtractor(), ['outline', pdf.path])),
      ),
    )
    const createdAt = new Date().toISOString()
    const job: IngestJob = {
      id,
      folder,
      pdf,
      pages: null,
      createdAt,
      state: {
        ...emptyIngestState(createdAt),
        pageCount: out.pages,
        outline: out.outline,
        pdfTitle: out.title?.trim() || null,
        pdfAuthor: out.author?.trim() || null,
        chapters: out.chapters,
        target: input.target ?? null,
      },
    }
    await writeJobJson(job)
    return job
  } catch (err) {
    await rm(folder, { recursive: true, force: true })
    throw err instanceof z.ZodError || err instanceof SyntaxError
      ? new Error(`The extractor's outline is malformed: ${err.message.slice(0, 200)}`)
      : err
  }
}

async function writeJobJson(job: IngestJob): Promise<void> {
  const data = { pdf: { file: job.pdf.file, sha256: job.pdf.sha256 }, pages: job.pages }
  const text = `${JSON.stringify({ ...data, createdAt: job.createdAt, state: job.state }, null, 1)}\n`
  // Written whole and renamed into place, so a reader never sees half a file.
  const tmp = join(job.folder, `job.json.${randomUUID().slice(0, 8)}`)
  await writeFile(tmp, text)
  await rename(tmp, join(job.folder, 'job.json'))
}

/** Changes a job's state; `updatedAt` is set. Returns the job as written. */
export async function updateIngestJob(
  dataDir: string,
  id: string,
  change: Partial<IngestState>,
): Promise<IngestJob> {
  const job = await readIngestJob(dataDir, id)
  const state = stateSchema.parse({
    ...job.state,
    ...change,
    updatedAt: new Date().toISOString(),
  })
  const next = { ...job, state }
  await writeJobJson(next)
  return next
}

function lastLine(stdout: string): string {
  return stdout.trim().split('\n').at(-1) ?? ''
}

function parseSummary(stdout: string): ExtractSummary {
  const last = lastLine(stdout)
  let value: unknown
  try {
    value = JSON.parse(last)
  } catch {
    throw new Error(`The extractor printed no summary: ${last.slice(0, 200)}`)
  }
  const parsed = summarySchema.safeParse(value)
  if (!parsed.success)
    throw new Error(`The extractor's summary is malformed: ${last.slice(0, 200)}`)
  return parsed.data
}

const progressSchema = z.object({
  progress: z.object({
    phase: z.enum(['pages', 'chapters']),
    done: z.number(),
    total: z.number(),
  }),
})

/**
 * Runs the extractor with argument arrays and returns its stdout. Progress lines on stderr
 * (`{"progress": …}`) go to `onProgress` as they come and stay out of an error's message.
 */
function runExtractor(
  cmd: ExtractorCommand,
  args: string[],
  opts: {
    signal?: AbortSignal
    onProgress?: (p: z.infer<typeof progressSchema>['progress']) => void
  } = {},
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let pending = ''
    const child = execFile(
      cmd.file,
      [...cmd.args, ...args],
      { maxBuffer: 64 * 1024 * 1024, signal: opts.signal },
      (err, stdout, stderr) => {
        if (!err) return resolvePromise(stdout)
        if (opts.signal?.aborted) return reject(new Error('Cancelled'))
        if ('code' in err && err.code === 'ENOENT') {
          return reject(new Error(`Can't run ${cmd.file}: book extract needs uv and Python 3.12`))
        }
        const tail = String(stderr)
          .split('\n')
          .filter((l) => l.trim() && !l.startsWith('{"progress"'))
          .slice(-5)
          .join('\n')
        reject(new Error(`The extractor failed${tail ? `:\n${tail}` : ''}`))
      },
    )
    const onProgress = opts.onProgress
    if (!onProgress) return
    child.stderr?.on('data', (chunk: Buffer | string) => {
      pending += String(chunk)
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('{"progress"')) continue
        try {
          const parsed = progressSchema.safeParse(JSON.parse(line))
          if (parsed.success) onProgress(parsed.data.progress)
        } catch {
          // Not a progress line after all.
        }
      }
    })
  })
}

/** What a run writes into a job folder; a new run replaces all of it. */
const RUN_OUTPUTS: readonly string[] = [
  'chapters',
  'assets',
  'flags',
  'pages',
  'agent',
  'extract.json',
  'flags.json',
  'edits.json',
]

/**
 * Extracts a job's chapters in one run into a fresh folder inside the job, and swaps
 * its output in only when it succeeds, so a failed or cancelled run keeps the last one.
 */
export async function runJobExtraction(input: {
  job: IngestJob
  chapters: readonly IngestState['chapters'][number][]
  signal?: AbortSignal
  onProgress?: (p: { phase: 'pages' | 'chapters'; done: number; total: number }) => void
  extractor?: ExtractorCommand
}): Promise<ExtractSummary> {
  const { job } = input
  const run = join(job.folder, `run-${randomUUID().slice(0, 8)}`)
  await mkdir(run)
  try {
    const list = join(run, 'chapters.json')
    await writeFile(list, JSON.stringify(input.chapters))
    const out = join(run, 'out')
    const stdout = await runExtractor(
      input.extractor ?? defaultExtractor(),
      ['extract', job.pdf.path, out, '--chapters', list, '--progress'],
      { signal: input.signal, onProgress: input.onProgress },
    )
    const summary = parseSummary(stdout)
    for (const name of RUN_OUTPUTS) {
      await rm(join(job.folder, name), { recursive: true, force: true })
      try {
        await rename(join(out, name), join(job.folder, name))
      } catch (err) {
        if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) throw err
      }
    }
    return summary
  } finally {
    await rm(run, { recursive: true, force: true })
  }
}

/** The 1-based PDF pages a chapter's Markdown covers, from its page markers. */
export function pdfPageRange(text: string): { first: number; last: number } | null {
  const pages = [...text.matchAll(/full-pdf-page: (\d+)/g)].map((m) => Number(m[1]))
  if (pages.length === 0) return null
  return { first: Math.min(...pages), last: Math.max(...pages) }
}

/** A job folder's chapters as written, for a job made before chapters were kept in its state. */
async function chaptersOfFolder(
  folder: string,
  summary?: ExtractSummary,
): Promise<IngestState['chapters']> {
  let names: string[]
  try {
    names = (await readdir(join(folder, 'chapters'))).filter((n) => /^\d{2}-.*\.md$/.test(n))
  } catch {
    return []
  }
  const out: IngestState['chapters'] = []
  for (const name of names.sort()) {
    const number = name.slice(0, 2)
    const text = await readFile(join(folder, 'chapters', name), 'utf8')
    const range = pdfPageRange(text)
    if (!range) continue
    const title =
      summary?.chapters.find((c) => c.number === number)?.title ??
      /^# (.+)$/m.exec(text)?.[1]?.trim() ??
      ''
    out.push({ number, title: title.slice(0, 200), ...range })
  }
  return out
}

async function pageCountOf(folder: string): Promise<number> {
  try {
    const record: unknown = JSON.parse(await readFile(join(folder, 'extract.json'), 'utf8'))
    const parsed = z.object({ source: z.object({ pages: z.number() }) }).safeParse(record)
    return parsed.success ? parsed.data.source.pages : 0
  } catch {
    return 0
  }
}

/** A job by id. A job the CLI made before web ingest existed gets a state read from its folder. */
export async function readIngestJob(dataDir: string, id: string): Promise<IngestJob> {
  const folder = jobFolder(dataDir, id)
  let text: string
  try {
    text = await readFile(join(folder, 'job.json'), 'utf8')
  } catch {
    throw new Error(`No extraction job ${id} in ${ingestDirFor(dataDir)}`)
  }
  const job = jobSchema.parse(JSON.parse(text))
  const pdf = { ...job.pdf, path: join(folder, 'pdf', job.pdf.file) }
  let state = job.state
  if (!state) {
    const chapters = await chaptersOfFolder(folder)
    state = {
      ...emptyIngestState(job.createdAt),
      status: 'extracted',
      pageCount: await pageCountOf(folder),
      chapters,
      extracted: chapters,
    }
  }
  return { pdf, pages: job.pages, createdAt: job.createdAt, id, folder, state }
}

/** Every job under `<data dir>/ingest/`, newest first. Folders that aren't jobs are skipped. */
export async function listIngestJobs(dataDir: string): Promise<IngestJob[]> {
  let names: string[]
  try {
    names = await readdir(ingestDirFor(dataDir))
  } catch {
    return []
  }
  const jobs: IngestJob[] = []
  for (const name of names) {
    if (!JOB.test(name)) continue
    try {
      jobs.push(await readIngestJob(dataDir, name))
    } catch {
      // Not a job, or one being written.
    }
  }
  return jobs.sort((a, b) => b.state.updatedAt.localeCompare(a.state.updatedAt))
}

/** Deletes a job folder. */
export async function removeIngestJob(dataDir: string, id: string): Promise<void> {
  await rm(jobFolder(dataDir, id), { recursive: true, force: true })
}

/**
 * On a server's start: a job still marked extracting was cut off by a restart and
 * becomes failed; jobs not updated for `maxAgeMs` are deleted. Returns what changed.
 */
export async function settleIngestJobs(
  dataDir: string,
  opts: { maxAgeMs: number; now?: Date },
): Promise<{ interrupted: string[]; removed: string[] }> {
  const now = (opts.now ?? new Date()).getTime()
  const interrupted: string[] = []
  const removed: string[] = []
  for (const job of await listIngestJobs(dataDir)) {
    if (now - Date.parse(job.state.updatedAt) > opts.maxAgeMs) {
      await removeIngestJob(dataDir, job.id)
      removed.push(job.id)
    } else if (job.state.status === 'extracting') {
      await updateIngestJob(dataDir, job.id, {
        status: 'failed',
        error: 'Interrupted by a server restart',
      })
      interrupted.push(job.id)
    }
  }
  return { interrupted, removed }
}

/** A small image of one PDF page for the chapter review, rendered once into `thumbs/`. */
export async function jobPageImage(
  job: IngestJob,
  page: number,
  extractor?: ExtractorCommand,
): Promise<Buffer> {
  if (!Number.isInteger(page) || page < 1 || (job.state.pageCount && page > job.state.pageCount)) {
    throw new Error(`No page ${page} in ${job.pdf.file}`)
  }
  const file = join(job.folder, 'thumbs', `page-${String(page).padStart(3, '0')}.png`)
  try {
    return await readFile(file)
  } catch {
    await runExtractorTool(
      ['render', job.pdf.path, join(job.folder, 'thumbs'), '--pages', String(page), '--dpi', '40'],
      extractor,
    )
    return await readFile(file)
  }
}

/**
 * Writes a transcription folder (`chapters/NN-*.md`, `assets/chNN/*`) built in memory, such as a
 * website's pages, under `<data dir>/ingest/` for `addBookChapters` to read. It has no job file,
 * so it never lists as a job; remove it with `removeIngestJob` and the returned id.
 */
export async function writeTranscriptionFolder(
  dataDir: string,
  chapters: readonly {
    number: string
    file: string
    text: string
    figures: readonly { name: string; data: Uint8Array }[]
  }[],
): Promise<{ id: string; folder: string }> {
  const id = `web-${randomUUID().slice(0, 8)}`
  const folder = jobFolder(dataDir, id)
  await mkdir(join(folder, 'chapters'), { recursive: true })
  for (const chapter of chapters) {
    if (!/^\d{2}$/.test(chapter.number) || !SEGMENT.test(chapter.file)) {
      throw new Error(`Invalid chapter file: ${chapter.file}`)
    }
    await writeFile(join(folder, 'chapters', chapter.file), chapter.text, { flag: 'wx' })
    if (chapter.figures.length === 0) continue
    const assets = join(folder, 'assets', `ch${chapter.number}`)
    await mkdir(assets, { recursive: true })
    for (const figure of chapter.figures) {
      if (!SEGMENT.test(figure.name)) throw new Error(`Invalid figure name: ${figure.name}`)
      await writeFile(join(assets, figure.name), figure.data, { flag: 'wx' })
    }
  }
  return { id, folder }
}

/** Writes a file inside a job folder (the agent pass's pages, the chapter it edited). */
export async function writeJobFile(
  job: IngestJob,
  path: string,
  data: string | Uint8Array,
): Promise<string> {
  const segments = path.split('/')
  if (!segments.every((seg) => SEGMENT.test(seg))) throw new Error(`Invalid job path: ${path}`)
  const target = join(job.folder, ...segments)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, data)
  return target
}

/** Runs one of the extractor's other commands on a job and returns its JSON output. */
export async function runExtractorTool(
  args: string[],
  extractor: ExtractorCommand = defaultExtractor(),
): Promise<unknown> {
  let stdout: string
  try {
    ;({ stdout } = await execFileAsync(extractor.file, [...extractor.args, ...args], {
      maxBuffer: 64 * 1024 * 1024,
    }))
  } catch (err) {
    const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr) : ''
    throw new Error(
      `pdf-extract ${args[0]} failed: ${stderr.trim().split('\n').slice(-3).join('\n')}`,
    )
  }
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? 'null')
}

const wordingSchema = z.object({
  ok: z.boolean(),
  reasons: z.array(z.string()),
  changed: z.boolean(),
  figures: z.number(),
})

/**
 * The wording check on one page of a book added from a PDF, against the PDF kept in
 * its `original/`. The two versions of the page go through a temporary folder, not the book.
 */
export async function checkBookPage(input: {
  bookRoot: string
  pdfFile: string
  page: number
  oldText: string
  newText: string
  spacingFree?: boolean
  extractor?: ExtractorCommand
}): Promise<z.infer<typeof wordingSchema>> {
  if (!SEGMENT.test(input.pdfFile)) throw new Error(`Invalid PDF name: ${input.pdfFile}`)
  const dir = await mkdtemp(join(tmpdir(), 'corvus-wording-'))
  try {
    await writeFile(join(dir, 'old.md'), input.oldText)
    await writeFile(join(dir, 'new.md'), input.newText)
    const args = [
      'wording-check',
      join(input.bookRoot, 'original', input.pdfFile),
      join(dir, 'old.md'),
      join(dir, 'new.md'),
      '--page',
      String(input.page),
      ...(input.spacingFree ? ['--spacing-free'] : []),
    ]
    return wordingSchema.parse(await runExtractorTool(args, input.extractor))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Renders PDF pages of a job into `pages/page-NNN.png` at 150 dpi. */
export async function renderJobPages(
  job: IngestJob,
  pages: readonly number[],
  extractor?: ExtractorCommand,
): Promise<void> {
  if (pages.length === 0) return
  await runExtractorTool(
    ['render', job.pdf.path, join(job.folder, 'pages'), '--pages', pages.join(',')],
    extractor,
  )
}
