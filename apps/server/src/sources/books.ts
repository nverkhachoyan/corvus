// Owns writes under `<data dir>/books/<id>/` and `<data dir>/ingest/`.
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
import { DEFAULT_MAX_FILE_BYTES, isEnoent } from './files.ts'
import { createFolderSource } from './folder.ts'
import { bookTempFiles, leftoversIn } from './leftovers.ts'
import { resolveInside } from './paths.ts'
import type { Role, Source, SourceConfig } from './types.ts'

export type BookFile = { path: string; data: string | Uint8Array }

export const BOOK_ROLES: { glob: string; role: Role }[] = [{ glob: 'ch*/*.md', role: 'reference' }]

const BOOK_IGNORE: readonly string[] = [
  'book.yaml',
  'original/**',
  'flags/**',
  'pages/**',
  '**/.tmp-*',
]

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function booksDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'books')
}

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

// Stages files in a temp dir and renames into place so failed writes leave no partial book.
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
      try {
        await rename(staging, root)
      } catch (swapErr) {
        await putBack(previous, root, swapErr)
        throw swapErr
      }
    }
    if (previous) await rm(previous, { recursive: true, force: true })
  } catch (err) {
    await rm(staging, { recursive: true, force: true })
    throw err
  }
  return root
}

// If this fails too, the old copy stays aside and restoreReplacedBook puts it back at the next start.
async function putBack(previous: string, root: string, cause: unknown): Promise<void> {
  try {
    await rename(previous, root)
  } catch (err) {
    const why = cause instanceof Error ? cause.message : String(cause)
    throw new Error(
      `Could not swap in the new copy of ${basename(root)} (${why}) or put the old one back; it is kept in ${basename(previous)} and restored when Corvus next starts`,
      { cause: err },
    )
  }
}

// Stages dot-files and renames into place before removing dropped paths; never removes `book.yaml`.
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
  // book.yaml goes in last, so a write that stops partway never lists files that aren't there.
  const ordered = [
    ...files.filter((file) => file.path !== 'book.yaml'),
    ...files.filter((file) => file.path === 'book.yaml'),
  ]
  try {
    for (const file of ordered) {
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

// Moves the folder aside first, so a removal that fails partway doesn't hold the book's id.
export async function removeBook(booksDir: string, root: string): Promise<void> {
  assertBookRoot(booksDir, root)
  const resolved = resolve(root)
  const removing = join(dirname(resolved), `.removing-${basename(resolved)}-${randomUUID()}`)
  try {
    await rename(resolved, removing)
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return
    throw err
  }
  await rm(removing, { recursive: true, force: true })
}

const BOOK_LEFTOVERS = ['staging', 'previous', 'removing'] as const

/** Ids of books that an interrupted write or delete left folders or temp files for. */
export async function bookLeftoverIds(booksDir: string): Promise<string[]> {
  const dir = resolve(booksDir)
  const ids = new Set((await leftoversIn(dir, BOOK_LEFTOVERS)).map((l) => l.id))
  for (const book of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!book.isDirectory() || book.name.startsWith('.') || ids.has(book.name)) continue
    if ((await bookTempFiles(join(dir, book.name))).length > 0) ids.add(book.name)
  }
  return [...ids].sort()
}

/**
 * When a replace was cut off after moving the book's folder aside, the aside copy is the only one
 * left, so it goes back in place instead of being tidied away. Returns its folder name, if any.
 * The caller holds the source lock for `id`.
 */
export async function restoreReplacedBook(booksDir: string, id: string): Promise<string | null> {
  const dir = resolve(booksDir)
  const root = join(dir, id)
  assertBookRoot(booksDir, root)
  try {
    await stat(root)
    return null
  } catch (err) {
    if (!isEnoent(err)) throw err
  }
  const aside = (await leftoversIn(dir, ['previous'])).filter((leftover) => leftover.id === id)
  if (aside.length === 0) return null
  const moved = await Promise.all(
    aside.map(async (leftover) => ({
      name: leftover.name,
      at: (await stat(join(dir, leftover.name))).ctimeMs,
    })),
  )
  const newest = moved.reduce((a, b) => (b.at > a.at ? b : a))
  await rename(join(dir, newest.name), root)
  return newest.name
}

/**
 * Removes what an interrupted write or delete of book `id` left behind and returns how many
 * folders and files that was. The caller holds the source lock for `id`, so none is in use.
 */
export async function removeBookLeftovers(booksDir: string, id: string): Promise<number> {
  const dir = resolve(booksDir)
  const root = join(dir, id)
  assertBookRoot(booksDir, root)
  let removed = 0
  for (const leftover of await leftoversIn(dir, BOOK_LEFTOVERS)) {
    if (leftover.id !== id) continue
    await rm(join(dir, leftover.name), { recursive: true, force: true })
    removed++
  }
  for (const path of await bookTempFiles(root)) {
    await rm(join(root, path), { force: true })
    removed++
  }
  return removed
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

export async function readBookPdf(root: string, pdfFile: string): Promise<Buffer> {
  if (!SEGMENT.test(pdfFile)) throw new Error(`Invalid PDF name: ${pdfFile}`)
  return readFile(await resolveInside(root, `original/${pdfFile}`))
}

export async function statBookPdf(root: string, pdfFile: string): Promise<{ size: number }> {
  if (!SEGMENT.test(pdfFile)) throw new Error(`Invalid PDF name: ${pdfFile}`)
  const info = await stat(await resolveInside(root, `original/${pdfFile}`))
  if (!info.isFile()) throw new Error(`Not a PDF file: ${pdfFile}`)
  return { size: info.size }
}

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

const execFileAsync = promisify(execFile)

const PDF_EXTRACTOR_DIR = fileURLToPath(new URL('../../../../tools/pdf-extract', import.meta.url))

function ingestDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'ingest')
}

export type IngestPdf = { file: string; sha256: string; path: string }

export type IngestJob = {
  id: string
  folder: string
  pdf: IngestPdf
  pages: string | null
  createdAt: string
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

export type IngestState = z.infer<typeof stateSchema>

const jobSchema = z.object({
  pdf: z.object({ file: z.string().regex(SEGMENT), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  pages: z.string().nullable(),
  createdAt: z.string(),
  state: stateSchema.optional(),
})

export type ExtractorCommand = { file: string; args: string[] }

function defaultExtractor(env: NodeJS.ProcessEnv = process.env): ExtractorCommand {
  const custom = env.CORVUS_PDF_EXTRACT
  if (custom) return { file: custom, args: [] }
  return { file: 'uv', args: ['run', '--quiet', '--project', PDF_EXTRACTOR_DIR, 'pdf-extract'] }
}

const JOB = /^[a-z0-9][a-z0-9-]{0,80}$/

function jobFolder(dataDir: string, id: string): string {
  if (!JOB.test(id)) throw new Error(`Not an extraction job: ${id}`)
  return join(ingestDirFor(dataDir), id)
}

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
  // Atomic write via temp + rename so readers never see a partial `job.json`.
  const tmp = join(job.folder, `job.json.${randomUUID().slice(0, 8)}`)
  await writeFile(tmp, text)
  await rename(tmp, join(job.folder, 'job.json'))
}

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
        reject(new Error(extractorFailure(String(stderr), 'The extractor failed', 5)))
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
          // Ignore non-JSON lines on stderr.
        }
      }
    })
  })
}

const failureSchema = z.object({ error: z.string().min(1) })

/** The extractor's own `{"error": …}` line when it explains a failure, else the stderr tail. */
function extractorFailure(stderr: string, prefix: string, tailLines: number): string {
  const lines = stderr.split('\n').filter((l) => l.trim() && !l.startsWith('{"progress"'))
  const last = lines.at(-1)?.trim() ?? ''
  if (last.startsWith('{"error"')) {
    try {
      const parsed = failureSchema.safeParse(JSON.parse(last))
      if (parsed.success) return parsed.data.error
    } catch {
      // Not JSON after all: fall back to the tail.
    }
  }
  const tail = lines.slice(-tailLines).join('\n')
  return tail ? `${prefix}:\n${tail}` : prefix
}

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

// Extracts into a temp subfolder and swaps outputs on success so failures keep the prior run.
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

export function pdfPageRange(text: string): { first: number; last: number } | null {
  const pages = [...text.matchAll(/full-pdf-page: (\d+)/g)].map((m) => Number(m[1]))
  if (pages.length === 0) return null
  return { first: Math.min(...pages), last: Math.max(...pages) }
}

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

// Backfills state from folder contents for legacy CLI jobs written without `state`.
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
    } catch {}
  }
  return jobs.sort((a, b) => b.state.updatedAt.localeCompare(a.state.updatedAt))
}

export async function removeIngestJob(dataDir: string, id: string): Promise<void> {
  await rm(jobFolder(dataDir, id), { recursive: true, force: true })
}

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

// Omits `job.json` so transient web transcription folders never list as PDF ingest jobs.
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
    throw new Error(extractorFailure(stderr, `pdf-extract ${args[0]} failed`, 3))
  }
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? 'null')
}

const wordingSchema = z.object({
  ok: z.boolean(),
  reasons: z.array(z.string()),
  changed: z.boolean(),
  figures: z.number(),
})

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
