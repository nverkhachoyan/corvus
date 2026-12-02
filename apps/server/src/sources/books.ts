/**
 * Books Corvus keeps (ADR-0013): a chapter transcription split into sections, under
 * `<data dir>/books/<id>/`. Besides uploads.ts, this is the one
 * module allowed to write inside a source root, and only there. A book is written whole: into a
 * temporary folder first, then renamed into place, so a failed or interrupted write never leaves
 * half a book behind.
 *
 * It also owns `<data dir>/ingest/` (ADR-0016): one folder per PDF extraction, which the
 * extractor writes in the transcription layout `book add` reads.
 */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFile,
  mkdir,
  mkdtemp,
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
export const BOOK_IGNORE: readonly string[] = ['book.yaml', 'original/**', 'flags/**']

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
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, path)
      else if (entry.isFile()) files.push({ path, data: await readFile(full) })
    }
  }
  await walk(resolve(root), '')
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

// ---------------------------------------------------------------------------------------------
// PDF extraction jobs (ADR-0016)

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

const jobSchema = z.object({
  pdf: z.object({ file: z.string().regex(SEGMENT), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  pages: z.string().nullable(),
  createdAt: z.string(),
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

/**
 * Extracts a PDF into a new job folder under `<data dir>/ingest/`. The PDF is only read; the job
 * keeps its own copy, which `book add` puts in the book's `original/`. A failed run leaves no job.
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
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const stem = basename(pdfPath)
    .replace(/\.pdf$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
  const id = `${stem.replace(/^-+|-+$/g, '').slice(0, 40) || 'pdf'}-${randomUUID().slice(0, 8)}`
  const folder = jobFolder(input.dataDir, id)
  await mkdir(folder, { recursive: true })
  try {
    const file = SEGMENT.test(basename(pdfPath)) ? basename(pdfPath) : `${stem || 'book'}.pdf`
    const copy = join(folder, 'pdf', file)
    await mkdir(dirname(copy))
    await copyFile(pdfPath, copy)
    const cmd = input.extractor ?? defaultExtractor()
    const args = [...cmd.args, 'extract', copy, folder]
    if (input.pages) args.push('--pages', input.pages)
    if (input.chapter) args.push('--chapter', input.chapter)
    if (input.title) args.push('--title', input.title)
    let stdout: string
    try {
      ;({ stdout } = await execFileAsync(cmd.file, args, { maxBuffer: 64 * 1024 * 1024 }))
    } catch (err) {
      const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr) : ''
      const tail = stderr.trim().split('\n').slice(-5).join('\n')
      if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
        throw new Error(`Can't run ${cmd.file}: book extract needs uv and Python 3.12 (ADR-0016)`)
      }
      throw new Error(`The extractor failed${tail ? `:\n${tail}` : ''}`)
    }
    const summary = parseSummary(stdout)
    const job: IngestJob = {
      id,
      folder,
      pdf: { file, sha256, path: copy },
      pages: input.pages ?? null,
      createdAt: new Date().toISOString(),
    }
    await writeFile(join(folder, 'job.json'), `${JSON.stringify(job, null, 1)}\n`)
    return { job, summary }
  } catch (err) {
    await rm(folder, { recursive: true, force: true })
    throw err
  }
}

function parseSummary(stdout: string): ExtractSummary {
  const last = stdout.trim().split('\n').at(-1) ?? ''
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

/** A job by id, as `extractPdf` left it. */
export async function readIngestJob(dataDir: string, id: string): Promise<IngestJob> {
  const folder = jobFolder(dataDir, id)
  let text: string
  try {
    text = await readFile(join(folder, 'job.json'), 'utf8')
  } catch {
    throw new Error(`No extraction job ${id} in ${ingestDirFor(dataDir)}`)
  }
  const job = jobSchema.parse(JSON.parse(text))
  return { ...job, id, folder, pdf: { ...job.pdf, path: join(folder, 'pdf', job.pdf.file) } }
}

/** Deletes a job folder. */
export async function removeIngestJob(dataDir: string, id: string): Promise<void> {
  await rm(jobFolder(dataDir, id), { recursive: true, force: true })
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
 * The wording check (ADR-0016) on one page of a book added from a PDF, against the PDF kept in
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
