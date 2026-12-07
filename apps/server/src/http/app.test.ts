import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import type { ChatProvider, Detection, TurnInput } from '@corvus/provider-core/types'
import type { ArtifactDto, ArtifactSummaryDto, AttemptDto } from '@corvus/shared/artifacts'
import type { BookDto, BookFlagDto } from '@corvus/shared/books'
import type { ChatEvent, ThreadDetailDto, ThreadDto, TurnStreamEvent } from '@corvus/shared/chat'
import type { ApiError } from '@corvus/shared/common'
import type { NotebookDto, StatusDto } from '@corvus/shared/notebooks'
import type { ProviderDto } from '@corvus/shared/providers'
import type {
  FileDto,
  IndexResultDto,
  ListDto,
  SearchHitDto,
  SourceDto,
} from '@corvus/shared/sources'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { saveEdits } from '../book-flags.ts'
import { addBook, buildBook } from '../books.ts'
import { addMessage, createThread, getMessages, getThread } from '../chat/threads.ts'
import { saveGenerated } from '../generators/index.ts'
import { indexSource } from '../index/indexer.ts'
import { createIngestRunner } from '../ingest.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/index.ts'
import { openMemoryDb } from '../store/index.ts'
import type { Watcher } from '../watch/index.ts'
import { createApp, parseByteRange } from './app.ts'
import { runServe } from './serve.ts'

class FakeChatProvider implements ChatProvider {
  readonly id = 'fake-provider'
  readonly label = 'Fake Provider'
  fastModeBlockedReason: string | null = null
  async listModels() {
    return [
      {
        id: 'default',
        label: 'Default',
        note: 'Default model',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        fastMode: true,
      },
      { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'medium', 'high'] },
    ]
  }
  async fastModeUnavailable() {
    return this.fastModeBlockedReason
  }
  calls: TurnInput[] = []
  scriptedResponses: ((input: TurnInput) => AsyncIterable<ChatEvent>)[] = []

  async detect(): Promise<Detection> {
    return { available: true, detail: 'ready' }
  }

  async *turn(input: TurnInput): AsyncIterable<ChatEvent> {
    this.calls.push(input)
    const handler = this.scriptedResponses.shift()
    if (!handler) {
      yield { type: 'done', status: 'completed' }
      return
    }
    yield* handler(input)
  }
}

function parseSSEEvents(raw: string): TurnStreamEvent[] {
  const lines = raw.split('\n')
  const events: TurnStreamEvent[] = []
  for (const line of lines) {
    if (line.startsWith('data: ')) {
      const jsonStr = line.slice('data: '.length).trim()
      if (jsonStr) {
        events.push(JSON.parse(jsonStr) as TurnStreamEvent)
      }
    }
  }
  return events
}

/** GET `/api/notebooks` on a running server with a chosen Host header, which fetch can't set. */
function statusWithHost(baseUrl: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(`${baseUrl}/api/notebooks`, { headers: { Host: host } }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}

describe('HTTP API (app.ts)', () => {
  it('returns status shape with files/chunks counts, git branch/head, watching flag', async () => {
    const db = openMemoryDb()
    const gitDir = await tempDir('corvus-test-git-')
    await git(gitDir, 'init')
    await git(gitDir, 'checkout', '-b', 'feature-status')
    await writeFile(join(gitDir, 'hello.c'), 'int main() { return 0; }\n')
    const headSha = await commitAll(gitDir, 'initial commit')

    const folderDir = await tempDir('corvus-test-folder-')
    await writeFile(join(folderDir, 'notes.md'), '# Notes\nSome content\n')

    const gitSource = await addSource(db, {
      notebookId: 'default',
      id: 'git-src',
      kind: 'git',
      rootPath: gitDir,
    })
    const folderSource = await addSource(db, {
      notebookId: 'default',
      id: 'folder-src',
      kind: 'folder',
      rootPath: folderDir,
    })

    await indexSource(db, gitSource)
    await indexSource(db, folderSource)

    const watchers = new Map<string, Watcher>()
    const fakeWatcher: Watcher = { close: async () => {}, idle: async () => {} }
    watchers.set('git-src', fakeWatcher)

    const provider = new FakeChatProvider()
    const app = createApp({
      db,
      providers: [provider],
      watchers,
      startWatcher: async () => {},
    })

    const res = await app.request('/api/notebooks/default/status')
    expect(res.status).toBe(200)
    const status = (await res.json()) as StatusDto

    expect(status.providers).toHaveLength(1)
    expect(status.providers[0]).toEqual({
      id: 'fake-provider',
      label: 'Fake Provider',
      available: true,
      detail: 'ready',
      models: [
        {
          id: 'default',
          label: 'Default',
          note: 'Default model',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          fastMode: true,
        },
        {
          id: 'sonnet',
          label: 'Sonnet',
          efforts: ['low', 'medium', 'high'],
        },
      ],
    })

    expect(status.sources).toHaveLength(2)

    const gitDto = status.sources.find((s) => s.id === 'git-src')
    expect(gitDto).toBeDefined()
    expect(gitDto?.kind).toBe('git')
    expect(gitDto?.files).toBe(1)
    expect(gitDto?.chunks).toBeGreaterThan(0)
    expect(gitDto?.watching).toBe(true)
    expect(gitDto?.git).toEqual({
      branch: 'feature-status',
      head: headSha,
      uncommitted: 0,
      changes: [],
    })

    const folderDto = status.sources.find((s) => s.id === 'folder-src')
    expect(folderDto).toBeDefined()
    expect(folderDto?.kind).toBe('folder')
    expect(folderDto?.files).toBe(1)
    expect(folderDto?.chunks).toBeGreaterThan(0)
    expect(folderDto?.watching).toBe(false)
    expect(folderDto?.git).toBeNull()

    await writeFile(join(gitDir, 'hello.c'), 'int main() { return 1; }\n')
    await mkdir(join(gitDir, 'ch6'))
    await writeFile(join(gitDir, 'ch6', 'new.c'), 'int x;\n')
    const dirty = (await (await app.request('/api/notebooks/default/status')).json()) as StatusDto
    const dirtyGit = dirty.sources.find((s) => s.id === 'git-src')?.git
    expect(dirtyGit?.uncommitted).toBe(2)
    expect(dirtyGit?.changes).toHaveLength(2)
    expect(dirtyGit?.changes).toContainEqual({ path: 'ch6/', status: '??' })
    expect(dirtyGit?.changes).toContainEqual({ path: 'hello.c', status: ' M' })

    db.close()
  })

  it('supports providers endpoint with caching and includes fastModeUnavailable', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.fastModeBlockedReason = 'Fast mode needs a first-party Anthropic account'
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const res = await app.request('/api/providers')
    expect(res.status).toBe(200)
    const list = (await res.json()) as ProviderDto[]
    expect(list).toEqual([
      {
        id: 'fake-provider',
        label: 'Fake Provider',
        available: true,
        detail: 'ready',
        fastModeUnavailable: 'Fast mode needs a first-party Anthropic account',
        models: [
          {
            id: 'default',
            label: 'Default',
            note: 'Default model',
            efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
            fastMode: true,
          },
          { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'medium', 'high'] },
        ],
      },
    ])
    db.close()
  })

  it('checks a website import before fetching anything', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-website-')
    const base = { db, providers: [], watchers: new Map(), startWatcher: async () => {} }
    const post = (app: ReturnType<typeof createApp>, body: unknown) =>
      app.request('/api/notebooks/default/sources/website', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    const bare = createApp(base)
    expect((await post(bare, { id: 'bgc', url: 'https://beej.us/' })).status).toBe(503)

    const app = createApp({
      ...base,
      booksDir: join(dataDir, 'books'),
      ingest: { dataDir, runner: createIngestRunner({ db, dataDir, providers: [] }) },
    })
    const notWeb = await post(app, { id: 'bgc', url: 'file:///etc/passwd' })
    expect(notWeb.status).toBe(400)
    expect(await notWeb.json()).toEqual({ error: 'Only http and https websites can be imported' })
    expect((await post(app, { id: 'Bad Id', url: 'https://beej.us/' })).status).toBe(400)
    expect((await post(app, { id: 'bgc' })).status).toBe(400)
    db.close()
  })

  it('uploads a Markdown file as a file source, serves it, and deletes its copy on remove', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-uploads-')
    const uploadsDir = join(dataDir, 'uploads')
    const startedWatchers: string[] = []
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async (id) => {
        startedWatchers.push(id)
      },
      uploadsDir,
    })
    const post = (body: unknown) =>
      app.request('/api/notebooks/default/sources/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    const notMarkdown = await post({ id: 'pic', name: 'pic.png', text: 'x' })
    expect(notMarkdown.status).toBe(400)
    const sneaky = await post({ id: 'up', name: '../escape.md', text: '# hi' })
    expect(sneaky.status).toBe(400)
    expect(existsSync(join(dataDir, 'escape.md'))).toBe(false)

    const res = await post({
      id: 'ch6-notes',
      name: 'ch6 notes.md',
      text: '# Chapter 6\n\nIndirect blocks point to blocks of pointers.\n',
    })
    expect(res.status).toBe(201)
    const dto = (await res.json()) as SourceDto
    expect(dto.kind).toBe('file')
    expect(dto.file).toEqual({ path: 'ch6 notes.md', bytes: 58 })
    expect(dto.files).toBe(1)
    expect(dto.watching).toBe(false)
    expect(startedWatchers).toEqual([])
    const copy = join(uploadsDir, 'ch6-notes', 'ch6 notes.md')
    expect(await readFile(copy, 'utf8')).toMatch(/Indirect blocks/)

    const duplicate = await post({ id: 'ch6-notes', name: 'other.md', text: '# x' })
    expect(duplicate.status).toBe(400)

    const fileRes = await app.request(
      `/api/files?ref=${encodeURIComponent('ch6-notes:ch6 notes.md#L3-3')}`,
    )
    expect(fileRes.status).toBe(200)
    expect(((await fileRes.json()) as FileDto).totalLines).toBe(3)

    const del = await app.request('/api/sources/ch6-notes', { method: 'DELETE' })
    expect(del.status).toBe(200)
    expect(existsSync(join(uploadsDir, 'ch6-notes'))).toBe(false)
    db.close()
  })

  it('serves a book with its chapters, lists it as a source and deletes its folder on remove', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-books-')
    const booksDir = join(dataDir, 'books')
    const text =
      '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n\n## Structure\n\nGroups.\n'
    const built = buildBook({
      chapter: '06',
      transcription: {
        chapterFile: '06-files.md',
        text,
        bytes: Buffer.from(text),
        figures: [{ name: 'figure-6-1.png', data: Buffer.from([0x89, 0x50, 0]) }],
      },
      title: 'A Book',
      author: 'An Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([])
    const root = await writeBook(booksDir, 'the-book', built.files)
    await indexSource(
      db,
      await addSource(db, { id: 'the-book', notebookId: 'default', kind: 'book', rootPath: root }),
    )
    const startedWatchers: string[] = []
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async (id) => {
        startedWatchers.push(id)
      },
      booksDir,
    })

    const res = await app.request('/api/notebooks/default/books/the-book')
    expect(res.status).toBe(200)
    const book = (await res.json()) as BookDto
    expect(book.title).toBe('A Book')
    expect(book.chapters[0]?.sections.map((s) => s.file)).toEqual([
      'ch06/01-disks.md',
      'ch06/02-structure.md',
    ])
    expect((await app.request('/api/notebooks/default/books/nope')).status).toBe(404)
    const figure = await app.request(
      '/api/notebooks/default/books/the-book/assets/ch06/figure-6-1.png',
    )
    expect(figure.status).toBe(200)
    expect(figure.headers.get('content-type')).toBe('image/png')
    expect([...new Uint8Array(await figure.arrayBuffer())]).toEqual([0x89, 0x50, 0])
    for (const bad of ['book.yaml', 'assets/../book.yaml', 'ch06/01-disks.md']) {
      const res = await app.request(`/api/notebooks/default/books/the-book/${bad}`)
      expect(res.status).toBe(404)
    }
    expect((await app.request('/api/notebooks/other/books/the-book')).status).toBe(404)

    const sources = (await (
      await app.request('/api/notebooks/default/sources')
    ).json()) as SourceDto[]
    const dto = sources.find((s) => s.id === 'the-book')
    expect(dto?.kind).toBe('book')
    expect(dto?.book).toEqual({
      title: 'A Book',
      chapters: [{ id: 'ch06', title: 'Chapter 6: Files' }],
    })
    expect(dto?.roles).toEqual([{ glob: 'ch*/*.md', role: 'reference' }])
    expect(dto?.files).toBe(3)

    const del = await app.request('/api/sources/the-book', { method: 'DELETE' })
    expect(del.status).toBe(200)
    expect(existsSync(root)).toBe(false)
    db.close()
  })

  it('lists the flags of a book, serves their page images, accepts one and fixes a block', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-flags-')
    const booksDir = join(dataDir, 'books')
    const folder = join(dataDir, 'job')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    await mkdir(join(folder, 'flags'))
    const text = '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlat-ters.\n\nMore.\n'
    await writeFile(join(folder, 'chapters', '06-files.md'), text)
    await writeFile(join(folder, 'flags', 'page-003.png'), Buffer.from([0x89, 0x50]))
    const flag = (id: string, line: number) => ({
      id,
      chapter: '06',
      page: 3,
      pdf_page: 3,
      kind: 'hyphen',
      reason: `r${id}`,
      block: '',
      line,
      image: 'flags/page-003.png',
    })
    await writeFile(
      join(folder, 'flags.json'),
      JSON.stringify({ version: 1, flags: [flag('1', 6), flag('2', 8)] }),
    )
    await addBook(db, {
      id: 'pdf-book',
      notebookId: 'default',
      folder,
      chapter: '06',
      title: 'T',
      author: 'A',
      booksDir,
    })
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
      booksDir,
    })
    const base = '/api/notebooks/default/books/pdf-book'

    const list = async () =>
      (await (await app.request(`${base}/flags?chapter=ch06`)).json()) as BookFlagDto[]
    const flags = await list()
    expect(flags.map((f) => [f.reason, f.file, f.status, f.stale, f.image])).toEqual([
      ['r1', 'ch06/01-disks.md', 'open', false, 'flags/ch06/page-003.png'],
      ['r2', 'ch06/01-disks.md', 'open', false, 'flags/ch06/page-003.png'],
    ])
    const image = await app.request(`${base}/flags/ch06/page-003.png`)
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')

    const post = (path: string, body: unknown) =>
      app.request(`${base}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await post(`flags/${flags[1]?.id}`, { status: 'accepted' })).status).toBe(200)
    expect((await post(`flags/${flags[1]?.id}`, { status: 'fixed' })).status).toBe(400)
    expect((await post('flags/fnope', { status: 'accepted' })).status).toBe(404)

    const fixed = await post(`blocks/${flags[0]?.block}/fix`, { text: 'Platters.' })
    expect(fixed.status).toBe(200)
    expect(await fixed.json()).toEqual({ blockIds: [flags[0]?.block] })
    expect((await list()).map((f) => [f.reason, f.status])).toEqual([
      ['r1', 'fixed'],
      ['r2', 'accepted'],
    ])
    const section = await app.request(
      `/api/files?ref=${encodeURIComponent('pdf-book:ch06/01-disks.md')}`,
    )
    expect(((await section.json()) as FileDto).text).toContain('Platters.')
    expect((await post(`blocks/${flags[0]?.block}/fix`, { text: '  ' })).status).toBe(400)

    // The agent pass's edit of the page comes with its flags; asking needs a provider that sees.
    expect(flags[0]?.agentEdit).toBeNull()
    saveEdits(db, 'pdf-book', [
      {
        chapter: 'ch06',
        pdfPage: 3,
        provider: 'claude-code',
        model: 'sonnet',
        status: 'accepted',
        reason: null,
        oldText: 'a',
        newText: 'b',
        at: '2026-12-01T00:00:00.000Z',
      },
    ])
    expect((await list())[0]?.agentEdit).toEqual({ model: 'sonnet', oldText: 'a', newText: 'b' })
    const ask = await post(`blocks/${flags[0]?.block}/ask`, {})
    expect(ask.status).toBe(400)
    expect(await ask.json()).toEqual({ error: 'No provider that takes page images is available' })
    expect((await post(`blocks/${flags[0]?.block}/ask`, { provider: 'codex' })).status).toBe(400)
    db.close()
  })

  it('serves a book’s original PDF with HTTP Range support and 404s when none exists', async () => {
    expect(parseByteRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
    expect(parseByteRange('bytes=90-999', 100)).toEqual({ start: 90, end: 99 })
    expect(parseByteRange('bytes=95-', 100)).toEqual({ start: 95, end: 99 })
    expect(parseByteRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseByteRange('bytes=100-105', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=10-5', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=-0', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=0-0', 0)).toBe('unsatisfiable')
    expect(parseByteRange('items=0-5', 100)).toBeNull()
    expect(parseByteRange('bytes=0-1, 4-5', 100)).toBeNull()

    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-book-pdf-')
    const booksDir = join(dataDir, 'books')
    const folder = join(dataDir, 'job')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    await writeFile(join(folder, 'chapters', '01-intro.md'), '# Chapter 1: Intro\n\nHello.\n')
    const pdfBytes = Buffer.from('%PDF-1.4\n0123456789abcdef\n%%EOF\n')
    const pdfPath = join(folder, 'sample.pdf')
    await writeFile(pdfPath, pdfBytes)

    await addBook(db, {
      id: 'with-pdf',
      notebookId: 'default',
      folder,
      chapter: '01',
      title: 'With PDF',
      booksDir,
      pdf: { file: 'sample.pdf', sha256: 'a'.repeat(64), path: pdfPath },
    })
    await addBook(db, {
      id: 'no-pdf',
      notebookId: 'default',
      folder,
      chapter: '01',
      title: 'No PDF',
      booksDir,
    })

    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
      booksDir,
    })
    const url = '/api/notebooks/default/books/with-pdf/pdf'

    // HEAD reports total length and range support without sending a body.
    const head = await app.request(url, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('application/pdf')
    expect(head.headers.get('accept-ranges')).toBe('bytes')
    expect(head.headers.get('content-length')).toBe(String(pdfBytes.length))
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    // Full GET returns all bytes.
    const full = await app.request(url)
    expect(full.status).toBe(200)
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(Buffer.from(await full.arrayBuffer())).toEqual(pdfBytes)

    // Partial Range request returns 206 with exact slice and Content-Range.
    const partial = await app.request(url, { headers: { Range: 'bytes=0-7' } })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe(`bytes 0-7/${pdfBytes.length}`)
    expect(partial.headers.get('content-length')).toBe('8')
    expect(Buffer.from(await partial.arrayBuffer()).toString('utf8')).toBe('%PDF-1.4')

    // Open-ended tail Range request.
    const tailStart = pdfBytes.length - 6
    const tail = await app.request(url, { headers: { Range: `bytes=${tailStart}-` } })
    expect(tail.status).toBe(206)
    expect(tail.headers.get('content-range')).toBe(
      `bytes ${tailStart}-${pdfBytes.length - 1}/${pdfBytes.length}`,
    )
    expect(Buffer.from(await tail.arrayBuffer()).toString('utf8')).toBe('%%EOF\n')

    // Unsatisfiable range returns 416 with total size.
    const badRange = await app.request(url, { headers: { Range: 'bytes=99999-' } })
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('content-range')).toBe(`bytes */${pdfBytes.length}`)

    // Books without an original PDF and unknown books return 404.
    expect((await app.request('/api/notebooks/default/books/no-pdf/pdf')).status).toBe(404)
    expect((await app.request('/api/notebooks/default/books/missing/pdf')).status).toBe(404)
    db.close()
  })

  it('handles add source (validation error, success indexes and calls startWatcher), delete, and reindex', async () => {
    const db = openMemoryDb()
    const srcDir = await tempDir('corvus-add-src-')
    await writeFile(join(srcDir, 'file.txt'), 'hello\n')

    const startedWatchers: string[] = []
    const watchers = new Map<string, Watcher>()
    let watcherClosed = false
    const fakeWatcher: Watcher = {
      close: async () => {
        watcherClosed = true
      },
      idle: async () => {},
    }

    const app = createApp({
      db,
      providers: [],
      watchers,
      startWatcher: async (id) => {
        startedWatchers.push(id)
        watchers.set(id, fakeWatcher)
      },
    })

    // Validation error: invalid id
    const badRes = await app.request('/api/notebooks/default/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'INVALID_ID!', path: srcDir }),
    })
    expect(badRes.status).toBe(400)

    // Validation error: path does not exist
    const noPathRes = await app.request('/api/notebooks/default/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'valid-id', path: '/non/existent/path/xyz' }),
    })
    expect(noPathRes.status).toBe(400)

    const post = (body: unknown) =>
      app.request('/api/notebooks/default/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    // A relative path is refused rather than resolved against the server's cwd
    const relRes = await post({ id: 'rel', path: 'docs' })
    expect(relRes.status).toBe(400)
    expect(((await relRes.json()) as ApiError).error).toMatch(/absolute path/)

    // ~/ is expanded to the home directory (this one doesn't exist)
    const tildeRes = await post({ id: 'tilde', path: '~/corvus-no-such-dir-xyz' })
    expect(((await tildeRes.json()) as ApiError).error).toMatch(
      /^Path does not exist: \/.*\/corvus-no-such-dir-xyz$/,
    )

    // A file is not a source, and nothing is left registered
    const otherDir = await tempDir('corvus-add-file-')
    await writeFile(join(otherDir, 'note.md'), '# Note\n')
    const fileRes = await post({ id: 'a-file', path: join(otherDir, 'note.md') })
    expect(fileRes.status).toBe(400)
    expect(((await fileRes.json()) as ApiError).error).toMatch(/Not a directory/)
    expect((await app.request('/api/sources/a-file/index', { method: 'POST' })).status).toBe(404)

    // Successful add
    const addRes = await app.request('/api/notebooks/default/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'my-src', path: srcDir, kind: 'folder' }),
    })
    expect(addRes.status).toBe(201)
    const created = (await addRes.json()) as SourceDto
    expect(created.id).toBe('my-src')
    expect(created.files).toBe(1)
    expect(created.chunks).toBeGreaterThan(0)
    expect(startedWatchers).toContain('my-src')

    // Reindex source
    const reindexRes = await app.request('/api/sources/my-src/index', { method: 'POST' })
    expect(reindexRes.status).toBe(200)
    const reindexResult = (await reindexRes.json()) as IndexResultDto
    expect(reindexResult.unchanged).toBe(1)
    expect(reindexResult.durationMs).toBeGreaterThanOrEqual(0)

    // Delete source
    const delRes = await app.request('/api/sources/my-src', { method: 'DELETE' })
    expect(delRes.status).toBe(200)
    expect(watcherClosed).toBe(true)
    expect(watchers.has('my-src')).toBe(false)

    // Delete non-existent
    const delMissing = await app.request('/api/sources/my-src', { method: 'DELETE' })
    expect(delMissing.status).toBe(404)

    db.close()
  })

  it('reads files with and without range, and rejects .. ref with 400 without leaking absolute paths', async () => {
    const db = openMemoryDb()
    const srcDir = await tempDir('corvus-files-')
    await writeFile(join(srcDir, 'sample.txt'), 'line1\nline2\nline3\nline4\nline5\n')

    await addSource(db, {
      notebookId: 'default',
      id: 'test-src',
      kind: 'folder',
      rootPath: srcDir,
    })
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Whole file
    const fullRes = await app.request('/api/files?ref=test-src:sample.txt')
    expect(fullRes.status).toBe(200)
    const fullDto = (await fullRes.json()) as FileDto
    expect(fullDto.ref).toBe('test-src:sample.txt')
    expect(fullDto.sourceId).toBe('test-src')
    expect(fullDto.path).toBe('sample.txt')
    expect(fullDto.text).toBe('line1\nline2\nline3\nline4\nline5\n')
    expect(fullDto.totalLines).toBe(5)
    expect(fullDto.range).toBeNull()

    // With line range
    const rangeRes = await app.request(
      `/api/files?ref=${encodeURIComponent('test-src:sample.txt#L2-4')}`,
    )
    expect(rangeRes.status).toBe(200)
    const rangeDto = (await rangeRes.json()) as FileDto
    expect(rangeDto.range).toEqual({ start: 2, end: 4 })
    expect(rangeDto.text).toBe('line1\nline2\nline3\nline4\nline5\n')
    expect(rangeDto.totalLines).toBe(5)

    // Ref with ..
    const dotDotRes = await app.request('/api/files?ref=test-src:../outside.txt')
    expect(dotDotRes.status).toBe(400)
    const errBody = await dotDotRes.text()
    expect(errBody).not.toContain(srcDir)
    expect(errBody).not.toContain('/home')
    expect(errBody).not.toContain('/tmp')

    // Missing file
    const missingRes = await app.request('/api/files?ref=test-src:missing.txt')
    expect(missingRes.status).toBe(404)

    // Unknown source
    const unknownSrcRes = await app.request('/api/files?ref=unknown:sample.txt')
    expect(unknownSrcRes.status).toBe(404)

    db.close()
  })

  it('lists immediate children at source root or subdirectory', async () => {
    const db = openMemoryDb()
    const srcDir = await tempDir('corvus-list-')
    await mkdir(join(srcDir, 'sub'), { recursive: true })
    await writeFile(join(srcDir, 'root.txt'), 'root file\n')
    await writeFile(join(srcDir, 'sub', 'nested.txt'), 'nested file\n')

    await addSource(db, { notebookId: 'default', id: 'src', kind: 'folder', rootPath: srcDir })
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Root listing
    const rootRes = await app.request('/api/list?ref=src:')
    expect(rootRes.status).toBe(200)
    const rootDto = (await rootRes.json()) as ListDto
    expect(rootDto.ref).toBe('src:')
    expect(rootDto.entries).toEqual([
      { name: 'sub', path: 'sub', kind: 'dir' },
      { name: 'root.txt', path: 'root.txt', kind: 'file', size: 10 },
    ])

    // Subdirectory listing
    const subRes = await app.request('/api/list?ref=src:sub')
    expect(subRes.status).toBe(200)
    const subDto = (await subRes.json()) as ListDto
    expect(subDto.entries).toEqual([
      { name: 'nested.txt', path: 'sub/nested.txt', kind: 'file', size: 12 },
    ])

    // Malformed list ref with ..
    const badRes = await app.request('/api/list?ref=src:../')
    expect(badRes.status).toBe(400)

    db.close()
  })

  it('searches indexed sources with optional filters', async () => {
    const db = openMemoryDb()
    const srcDir = await tempDir('corvus-search-')
    await writeFile(
      join(srcDir, 'doc.md'),
      '# Search Testing\nThis is a unique keyword zebra999.\n',
    )

    const src = await addSource(db, {
      notebookId: 'default',
      id: 'search-src',
      kind: 'folder',
      rootPath: srcDir,
    })
    await indexSource(db, src)

    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const res = await app.request('/api/notebooks/default/search?q=zebra999')
    expect(res.status).toBe(200)
    const hits = (await res.json()) as SearchHitDto[]
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]?.sourceId).toBe('search-src')
    expect(hits[0]?.path).toBe('doc.md')
    expect(hits[0]?.snippet).toContain('zebra999')

    // Invalid role
    const badRole = await app.request('/api/notebooks/default/search?q=test&role=invalid_role')
    expect(badRole.status).toBe(400)

    db.close()
  })

  it('handles threads CRUD and updates updatedAt correctly', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Create thread
    const createRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'sonnet' }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as ThreadDto
    expect(created.id).toBeDefined()
    expect(created.provider).toBe('fake-provider')
    expect(created.model).toBe('sonnet')
    expect(created.updatedAt).toBe(created.createdAt)

    // Add message
    const msg = addMessage(db, created.id, { role: 'user', content: 'hello from user' })

    // Thread detail
    const detailRes = await app.request(`/api/threads/${created.id}`)
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as ThreadDetailDto
    expect(detail.thread.id).toBe(created.id)
    expect(detail.thread.model).toBe('sonnet')
    expect(detail.thread.updatedAt).toBe(msg.createdAt)
    expect(detail.messages).toHaveLength(1)
    expect(detail.messages[0]?.content).toBe('hello from user')
    expect(detail.messages[0]?.model).toBeNull()

    // List threads
    const listRes = await app.request('/api/notebooks/default/threads')
    expect(listRes.status).toBe(200)
    const threads = (await listRes.json()) as ThreadDto[]
    expect(threads).toHaveLength(1)
    expect(threads[0]?.model).toBe('sonnet')
    expect(threads[0]?.updatedAt).toBe(msg.createdAt)

    // Delete thread
    const delRes = await app.request(`/api/threads/${created.id}`, { method: 'DELETE' })
    expect(delRes.status).toBe(200)
    expect(getMessages(db, created.id)).toHaveLength(0)

    // Get deleted
    const missingRes = await app.request(`/api/threads/${created.id}`)
    expect(missingRes.status).toBe(404)

    db.close()
  })

  it('validates and persists model on thread creation', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Invalid model
    const badRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'invalid-model' }),
    })
    expect(badRes.status).toBe(400)

    // Default model maps to null
    const defaultRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'fake-provider',
        model: 'default',
        effort: 'high',
        fastMode: true,
      }),
    })
    expect(defaultRes.status).toBe(201)
    const defaultDto = (await defaultRes.json()) as ThreadDto
    expect(defaultDto.model).toBeNull()
    expect(defaultDto.effort).toBe('high')
    expect(defaultDto.fastMode).toBe(true)

    // Invalid effort for model
    const badEffortRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'sonnet', effort: 'max' }),
    })
    expect(badEffortRes.status).toBe(400)
    const badEffortBody = (await badEffortRes.json()) as ApiError
    expect(badEffortBody.error).toContain("Invalid effort 'max' for model 'sonnet'")

    // Fast mode on model that does not support it
    const badFastRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'sonnet', fastMode: true }),
    })
    expect(badFastRes.status).toBe(400)
    const badFastBody = (await badFastRes.json()) as ApiError
    expect(badFastBody.error).toContain("Model 'sonnet' does not support fast mode")

    // Fast mode when provider is blocked
    provider.fastModeBlockedReason = 'Fast mode needs a first-party Anthropic account'
    const blockedFastRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'default', fastMode: true }),
    })
    expect(blockedFastRes.status).toBe(400)
    const blockedFastBody = (await blockedFastRes.json()) as ApiError
    expect(blockedFastBody.error).toContain(
      'Fast mode is unavailable: Fast mode needs a first-party Anthropic account',
    )
    provider.fastModeBlockedReason = null

    db.close()
  })

  it('validates and persists effort and fastMode on turn request', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Hi' }
      yield { type: 'done', status: 'completed' }
    })
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Hi 2' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Invalid effort for effective model
    const badEffortTurn = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'sonnet', effort: 'max' }),
    })
    expect(badEffortTurn.status).toBe(400)

    // Fast mode on model without fast mode
    const badFastTurn = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'sonnet', fastMode: true }),
    })
    expect(badFastTurn.status).toBe(400)

    // Valid effort and fast mode saved on thread
    const turn1 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', effort: 'high', fastMode: true }),
    })
    expect(turn1.status).toBe(200)
    await turn1.text()
    const updatedThread = getThread(db, thread.id)
    expect(updatedThread?.effort).toBe('high')
    expect(updatedThread?.fastMode).toBe(true)
    expect(provider.calls[0]?.effort).toBe('high')
    expect(provider.calls[0]?.fastMode).toBe(true)

    // 'default' effort clears to null
    const turn2 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello again', effort: 'default', fastMode: false }),
    })
    expect(turn2.status).toBe(200)
    await turn2.text()
    const clearedThread = getThread(db, thread.id)
    expect(clearedThread?.effort).toBeNull()
    expect(clearedThread?.fastMode).toBe(false)
    expect(provider.calls[1]?.effort).toBeUndefined()
    expect(provider.calls[1]?.fastMode).toBe(false)

    db.close()
  })

  it('validates and persists model on turn request', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'model', model: 'claude-sonnet-4-4' }
      yield { type: 'text', text: 'Hi' }
      yield { type: 'done', status: 'completed' }
    })
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Hi again' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Invalid model -> 400
    const badTurn = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'nonexistent-model' }),
    })
    expect(badTurn.status).toBe(400)

    // Valid model 'sonnet' -> saved on thread, passed to turn
    const turn1 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'sonnet' }),
    })
    expect(turn1.status).toBe(200)
    await turn1.text()
    expect(getThread(db, thread.id)?.model).toBe('sonnet')
    expect(provider.calls[0]?.model).toBe('sonnet')

    // 'default' model -> clears thread model to null
    const turn2 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello again', model: 'default' }),
    })
    expect(turn2.status).toBe(200)
    await turn2.text()
    expect(getThread(db, thread.id)?.model).toBeNull()

    db.close()
  })

  it('streams a turn: user_message → event(s) → assistant_message in order', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Hello ' }
      yield {
        type: 'tool_call',
        id: 'tc1',
        name: 'search',
        input: { query: 'test' },
      }
      yield {
        type: 'tool_result',
        id: 'tc1',
        output: 'found',
        isError: false,
      }
      yield { type: 'text', text: 'learner!' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Greet me' }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')

    const rawSSE = await res.text()
    const sseEvents = parseSSEEvents(rawSSE)

    expect(sseEvents.length).toBeGreaterThan(3)

    // 1. user_message first
    expect(sseEvents[0]?.type).toBe('user_message')
    if (sseEvents[0]?.type === 'user_message') {
      expect(sseEvents[0].message.role).toBe('user')
      expect(sseEvents[0].message.content).toBe('Greet me')
    }

    // 2. Chat events in the middle
    const middleEvents = sseEvents.slice(1, -1)
    expect(middleEvents.every((e) => e.type === 'event')).toBe(true)

    // 3. assistant_message last
    const lastEvent = sseEvents[sseEvents.length - 1]
    expect(lastEvent?.type).toBe('assistant_message')
    if (lastEvent?.type === 'assistant_message') {
      expect(lastEvent.message.role).toBe('assistant')
      expect(lastEvent.message.content).toBe('Hello learner!')
      expect(lastEvent.message.events).toEqual([
        {
          type: 'tool_call',
          id: 'tc1',
          name: 'search',
          input: { query: 'test' },
          at: 6,
          startedAt: expect.any(Number),
        },
        {
          type: 'tool_result',
          id: 'tc1',
          output: 'found',
          isError: false,
          durationMs: expect.any(Number),
        },
        { type: 'done', status: 'completed' },
      ])
    }

    db.close()
  })

  it('rejects concurrent turn on the same thread with 409', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    let releaseTurn: () => void = () => {}
    const turnBlock = new Promise<void>((resolve) => {
      releaseTurn = resolve
    })

    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Starting turn...' }
      await turnBlock
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // Start first turn
    const firstTurnPromise = app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Turn 1' }),
    })

    // Allow event loop to process first turn start
    await new Promise((r) => setTimeout(r, 10))

    // Second turn to same thread
    const secondTurnRes = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Turn 2' }),
    })

    expect(secondTurnRes.status).toBe(409)
    const err: unknown = await secondTurnRes.json()
    expect(err).toHaveProperty('error')

    // Release first turn and clean up
    releaseTurn()
    const firstRes = await firstTurnPromise
    await firstRes.text()

    db.close()
  })

  it('on provider failure keeps partial assistant text and streams done failed event', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Partial text before crashing' }
      yield { type: 'done', status: 'failed', error: 'Provider blew up' }
    })

    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Will fail' }),
    })

    expect(res.status).toBe(200)
    const rawSSE = await res.text()
    const sseEvents = parseSSEEvents(rawSSE)

    const doneEvent = sseEvents.find(
      (e) => e.type === 'event' && e.event.type === 'done' && e.event.status === 'failed',
    )
    expect(doneEvent).toBeDefined()

    // Assistant message was kept and stored
    const messages = getMessages(db, thread.id)
    expect(messages).toHaveLength(2)
    expect(messages[1]?.role).toBe('assistant')
    expect(messages[1]?.content).toBe('Partial text before crashing')

    db.close()
  })

  it('returns 404 JSON for unknown /api routes', async () => {
    const db = openMemoryDb()
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const resGet = await app.request('/api/does-not-exist')
    expect(resGet.status).toBe(404)
    expect(await resGet.json()).toEqual({ error: 'Not found' })

    const resPost = await app.request('/api/does-not-exist', { method: 'POST' })
    expect(resPost.status).toBe(404)
    expect(await resPost.json()).toEqual({ error: 'Not found' })

    db.close()
  })

  it('serves static files and falls back to index.html with webDist configured', async () => {
    const db = openMemoryDb()
    const webDist = await tempDir('corvus-web-dist-')
    await writeFile(join(webDist, 'index.html'), '<html><body>SPA App</body></html>')
    await writeFile(join(webDist, 'app.js'), 'console.log("app");')

    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
      webDist,
    })

    // Serves static asset
    const jsRes = await app.request('/app.js')
    expect(jsRes.status).toBe(200)
    expect(await jsRes.text()).toBe('console.log("app");')

    // Root serves index.html
    const rootRes = await app.request('/')
    expect(rootRes.status).toBe(200)
    expect(await rootRes.text()).toContain('SPA App')

    // SPA fallback on non-api routes
    const spaRes = await app.request('/chat/some-thread-id')
    expect(spaRes.status).toBe(200)
    expect(await spaRes.text()).toContain('SPA App')

    db.close()
  })

  it('runs runServe on port 0 and cleanly shuts down on abort', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-serve-datadir-')
    const abort = new AbortController()
    const logs: string[] = []

    let boundUrl = ''
    const servePromise = runServe(db, {
      dataDir,
      host: '127.0.0.1',
      port: 0,
      signal: abort.signal,
      log: (line) => {
        logs.push(line)
        // The line may end with a note, e.g. "(no web build; ...)" on a fresh clone.
        const match = /^corvus: (http:\/\/\S+)/.exec(line)
        if (match?.[1]) {
          boundUrl = match[1]
        }
      },
    })

    // Wait until server logs the bound URL
    for (let i = 0; i < 50; i++) {
      if (boundUrl) break
      await new Promise((r) => setTimeout(r, 50))
    }

    expect(boundUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)

    // Test hitting the real HTTP server
    const res = await fetch(`${boundUrl}/api/notebooks/default/status`)
    expect(res.status).toBe(200)
    const json = (await res.json()) as StatusDto
    expect(json.sources).toEqual([])

    // The real server judges the Host header a browser sent, not just the bound address.
    expect(await statusWithHost(boundUrl, 'evil.example')).toBe(403)
    expect(await statusWithHost(boundUrl, 'box.tail1234.ts.net')).toBe(200)

    // Trigger abort and await shutdown
    abort.abort()
    await servePromise

    // Verify it is closed
    await expect(fetch(`${boundUrl}/api/notebooks/default/status`)).rejects.toThrow()
    db.close()
  })

  it('lists, shows, scores and deletes artifacts', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-test-artifacts-')
    await writeFile(join(folderDir, 'fs.md'), '# Inodes\n\nNames live in directories.\n')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folderDir })
    const saved = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Inodes',
        scope: { query: 'inodes' },
        payload: {
          questions: [
            {
              prompt: 'Where do names live?',
              choices: ['Inode', 'Directory'],
              answer: 1,
              explanation: 'Directories.',
              citations: ['notes:fs.md#L3'],
            },
          ],
        },
      },
      { notebookId: 'default', threadId: null, model: 'haiku' },
    )
    if (!saved.ok) throw new Error(saved.errors.join('\n'))
    const app = createApp({
      db,
      providers: [new FakeChatProvider()],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const list = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: saved.id, kind: 'quiz', itemCount: 1, files: 1 })

    const detailRes = await app.request(`/api/artifacts/${saved.id}`)
    const detail = (await detailRes.json()) as ArtifactDto
    expect(detail.kind).toBe('quiz')
    expect(detail.provenance[0]?.path).toBe('fs.md')

    const post = (answers: unknown) =>
      app.request(`/api/artifacts/${saved.id}/attempts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      })
    const attemptRes = await post([1])
    expect(attemptRes.status).toBe(201)
    expect(((await attemptRes.json()) as AttemptDto).score).toBe(1)
    expect((await post([0, 1])).status).toBe(400)
    expect((await post(['x'])).status).toBe(400)

    const after = (await (await app.request(`/api/artifacts/${saved.id}`)).json()) as ArtifactDto
    expect(after.attempts).toHaveLength(1)

    expect((await app.request('/api/artifacts/nope')).status).toBe(404)
    expect((await app.request(`/api/artifacts/${saved.id}`, { method: 'DELETE' })).status).toBe(200)
    const gone = await app.request(`/api/artifacts/${saved.id}`)
    expect(gone.status).toBe(404)
    expect(((await gone.json()) as ApiError).error).toMatch(/not found/)
  })

  it('keeps a turn running when the client disconnects, replays it on reattach, and cancels on request', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    provider.scriptedResponses.push(async function* (input) {
      yield { type: 'text', text: 'first ' }
      await gate
      yield { type: 'text', text: 'second' }
      yield { type: 'done', status: input.signal?.aborted ? 'interrupted' : 'completed' }
    })
    // The second turn waits until it is cancelled.
    provider.scriptedResponses.push(async function* (input) {
      yield { type: 'text', text: 'partial' }
      await new Promise<void>((resolve) => input.signal?.addEventListener('abort', () => resolve()))
      yield { type: 'done', status: 'interrupted' }
    })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })
    const thread = createThread(db, { notebookId: 'default' })
    const turn = (text: string) =>
      app.request(`/api/threads/${thread.id}/turn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })

    // Start a turn, read until the first text arrives, then disconnect.
    const res = await turn('hello')
    const reader = res.body?.getReader()
    if (!reader) throw new Error('no body')
    const decoder = new TextDecoder()
    let seen = ''
    while (!seen.includes('first ')) {
      const { value } = await reader.read()
      seen += decoder.decode(value)
    }
    await reader.cancel()

    const detail = async () =>
      (await (await app.request(`/api/threads/${thread.id}`)).json()) as ThreadDetailDto
    expect((await detail()).thread.running).toBe(true)
    expect(provider.calls[0]?.signal?.aborted).toBe(false)

    // Reattach: the backlog is replayed, then the rest streams in.
    const attach = app.request(`/api/threads/${thread.id}/turn`)
    release()
    const replay = parseSSEEvents(await (await attach).text())
    expect(replay[0]?.type).toBe('user_message')
    const texts = replay.flatMap((e) =>
      e.type === 'event' && e.event.type === 'text' ? [e.event.text] : [],
    )
    expect(texts).toEqual(['first ', 'second'])
    expect(replay.at(-1)?.type).toBe('assistant_message')
    expect((await detail()).thread.running).toBe(false)
    expect(getMessages(db, thread.id).map((m) => m.content)).toEqual(['hello', 'first second'])
    expect((await app.request(`/api/threads/${thread.id}/turn`)).status).toBe(404)

    // Explicit cancel stops the turn.
    const second = turn('again')
    await new Promise((resolve) => setTimeout(resolve, 20))
    const cancel = await app.request(`/api/threads/${thread.id}/cancel`, { method: 'POST' })
    expect(await cancel.json()).toEqual({ cancelled: true })
    const events = parseSSEEvents(await (await second).text())
    expect(
      events.some(
        (e) => e.type === 'event' && e.event.type === 'done' && e.event.status === 'interrupted',
      ),
    ).toBe(true)
    expect(provider.calls[1]?.signal?.aborted).toBe(true)
  })

  it('renames a thread via PATCH /api/threads/:id and validates title', async () => {
    const db = openMemoryDb()
    const app = createApp({
      db,
      providers: [new FakeChatProvider()],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const thread = createThread(db, { notebookId: 'default', title: 'Original title' })
    const res = await app.request(`/api/threads/${thread.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '  Renamed study session  ' }),
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as ThreadDto
    expect(updated.title).toBe('Renamed study session')
    expect(getThread(db, thread.id)?.title).toBe('Renamed study session')

    const bad = await app.request(`/api/threads/${thread.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' }),
    })
    expect(bad.status).toBe(400)

    const missing = await app.request('/api/threads/nonexistent', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Valid' }),
    })
    expect(missing.status).toBe(404)
  })

  it('reports live provenance staleness on artifacts list and detail', async () => {
    const db = openMemoryDb()
    const dir = await tempDir('corvus-test-stale-')
    const filePath = join(dir, 'notes.md')
    await writeFile(filePath, '# Chapter 6\n\nInodes and extents.\n')
    await addSource(db, { notebookId: 'default', id: 'study', kind: 'folder', rootPath: dir })

    const saved = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Extents quiz',
        scope: { refs: ['study:notes.md'] },
        payload: {
          questions: [
            {
              prompt: 'What is an extent?',
              choices: ['A contiguous run of blocks', 'A symlink'],
              answer: 0,
              explanation: 'Extents map contiguous runs.',
              citations: ['study:notes.md#L1-3'],
            },
          ],
        },
      },
      { notebookId: 'default', threadId: null, model: 'fake' },
    )
    if (!saved.ok) throw new Error(saved.errors.join('\n'))

    const app = createApp({
      db,
      providers: [new FakeChatProvider()],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const freshList = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(freshList[0]?.staleFiles).toBe(0)
    const freshDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(freshDetail.staleFiles).toBe(0)
    expect(freshDetail.provenance[0]?.stale).toBe(false)
    expect(freshDetail.provenance[0]?.missing).toBe(false)

    // Modify the cited file on disk: staleness should flip immediately.
    await writeFile(filePath, '# Chapter 6\n\nInodes, indirect blocks, and extents.\n')
    const staleList = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(staleList[0]?.staleFiles).toBe(1)
    const staleDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(staleDetail.staleFiles).toBe(1)
    expect(staleDetail.provenance[0]?.stale).toBe(true)
    expect(staleDetail.provenance[0]?.missing).toBe(false)
    expect(staleDetail.provenance[0]?.currentVersion).not.toBe(staleDetail.provenance[0]?.version)

    // Record an attempt before regenerating, then regenerate in place: staleness clears while history stays.
    const attemptRes = await app.request(`/api/artifacts/${saved.id}/attempts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answers: [0] }),
    })
    expect(attemptRes.status).toBe(201)

    const regenerated = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Stale test (updated)',
        scope: { refs: ['study:notes.md'] },
        payload: {
          questions: [
            {
              prompt: 'What does ch6 cover now?',
              choices: ['Extents', 'Sockets'],
              answer: 0,
              explanation: 'Line 3 mentions extents.',
              citations: ['study:notes.md#L3'],
            },
          ],
        },
        replaces: saved.id,
      },
      { notebookId: 'default', threadId: null, model: 'test' },
    )
    if (!regenerated.ok) throw new Error(regenerated.errors.join('\n'))
    expect(regenerated.replaced).toBe(true)

    const refreshedList = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(refreshedList).toHaveLength(1)
    expect(refreshedList[0]?.staleFiles).toBe(0)
    expect(refreshedList[0]?.attemptCount).toBe(1)
    expect(refreshedList[0]?.revision).toBe(2)

    const refreshedDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(refreshedDetail.staleFiles).toBe(0)
    expect(refreshedDetail.provenance[0]?.stale).toBe(false)
    expect(refreshedDetail.provenance[0]?.version).toBe(
      refreshedDetail.provenance[0]?.currentVersion,
    )
    expect(refreshedDetail.attempts).toHaveLength(1)
    expect(refreshedDetail.attempts[0]?.revision).toBe(1)

    // Remove the cited file: marked stale and missing.
    await rm(filePath)
    const missingDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(missingDetail.staleFiles).toBe(1)
    expect(missingDetail.provenance[0]?.stale).toBe(true)
    expect(missingDetail.provenance[0]?.missing).toBe(true)
    expect(missingDetail.provenance[0]?.currentVersion).toBeNull()
  })

  it('skips probing models/fastMode for unavailable providers and handles multi-provider switching', async () => {
    const db = openMemoryDb()

    let unavailableProbeCalls = 0
    let unavailableFastModeCalls = 0
    const unavailableProvider: ChatProvider = {
      id: 'codex',
      label: 'Codex',
      detect: async () => ({ available: false, detail: "Codex CLI ('codex') not found in PATH" }),
      listModels: async (opts) => {
        if (opts?.probe !== false) unavailableProbeCalls += 1
        return [{ id: 'default', label: 'Default' }]
      },
      fastModeUnavailable: async () => {
        unavailableFastModeCalls += 1
        return null
      },
      async *turn() {
        yield { type: 'done', status: 'failed', error: 'unavailable' }
      },
    }

    const providerA = new FakeChatProvider()
    providerA.scriptedResponses.push(async function* () {
      yield { type: 'session', sessionId: 'sess-from-a' }
      yield { type: 'model', model: 'sonnet-5' }
      yield { type: 'text', text: 'Answer from A' }
      yield { type: 'done', status: 'completed' }
    })

    const providerBCalls: TurnInput[] = []
    const providerB: ChatProvider = {
      id: 'grok',
      label: 'Grok CLI',
      detect: async () => ({ available: true, detail: 'grok 1.0.92' }),
      listModels: async () => [
        { id: 'default', label: 'Default', efforts: ['low', 'high'] },
        { id: 'grok-4.7', label: 'Grok 4.7', efforts: ['low', 'high'] },
      ],
      async *turn(input) {
        providerBCalls.push(input)
        yield { type: 'session', sessionId: 'sess-from-grok' }
        yield { type: 'model', model: 'grok-4.7' }
        yield { type: 'text', text: 'Answer from Grok' }
        yield { type: 'done', status: 'completed' }
      },
    }

    const app = createApp({
      db,
      providers: [providerA, unavailableProvider, providerB],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    // /api/providers skips probing unavailable providers.
    const providersRes = await app.request('/api/providers')
    expect(providersRes.status).toBe(200)
    const providersList = (await providersRes.json()) as ProviderDto[]
    expect(providersList.map((p) => ({ id: p.id, available: p.available }))).toEqual([
      { id: 'fake-provider', available: true },
      { id: 'codex', available: false },
      { id: 'grok', available: true },
    ])
    expect(unavailableProbeCalls).toBe(0)
    expect(unavailableFastModeCalls).toBe(0)

    // Unknown provider rejected on POST /api/threads.
    const unknownRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'nonexistent' }),
    })
    expect(unknownRes.status).toBe(400)

    // Create thread on provider A with fastMode + sonnet.
    const createRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'default', fastMode: true }),
    })
    expect(createRes.status).toBe(201)
    const thread = (await createRes.json()) as ThreadDto

    // Run turn 1 on provider A -> records provider_session = 'sess-from-a'.
    const turn1Res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'First question' }),
    })
    expect(turn1Res.status).toBe(200)
    await turn1Res.text()
    expect(getThread(db, thread.id)?.providerSession).toBe('sess-from-a')

    // Reject invalid model for grok when switching provider.
    const badModelSwitch = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Switch', provider: 'grok', model: 'sonnet' }),
    })
    expect(badModelSwitch.status).toBe(400)

    // Switch provider mid-thread to grok -> must clear stale resume session and pass history!
    const turn2Res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Second question', provider: 'grok', model: 'grok-4.7' }),
    })
    expect(turn2Res.status).toBe(200)
    const turn2Events = parseSSEEvents(await turn2Res.text())
    expect(turn2Events.some((e) => e.type === 'assistant_message')).toBe(true)

    expect(providerBCalls).toHaveLength(1)
    expect(providerBCalls[0]?.resume).toBeUndefined()
    expect(providerBCalls[0]?.history).toEqual([
      { role: 'user', content: 'First question' },
      { role: 'assistant', content: 'Answer from A' },
    ])
    const updatedThread = getThread(db, thread.id)
    expect(updatedThread?.provider).toBe('grok')
    expect(updatedThread?.providerSession).toBe('sess-from-grok')
    expect(updatedThread?.model).toBe('grok-4.7')
    expect(updatedThread?.fastMode).toBe(false)

    db.close()
  })

  it('lists, creates, renames and deletes notebooks, and scopes nested lists to one', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-test-nb-')
    await writeFile(join(folderDir, 'a.md'), '# A\nAbout inodes.\n')
    const app = createApp({
      db,
      providers: [new FakeChatProvider()],
      watchers: new Map(),
      startWatcher: async () => {},
    })
    const json = (body: unknown) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    const created = await app.request('/api/notebooks', json({ name: 'Operating systems' }))
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({ id: 'operating-systems', sources: 0, chats: 0 })
    expect((await app.request('/api/notebooks', json({ name: ' ' }))).status).toBe(400)

    const nb = '/api/notebooks/operating-systems'
    expect(
      (await app.request(`${nb}/sources`, json({ id: 'os-notes', path: folderDir }))).status,
    ).toBe(201)
    const dup = await app.request(
      '/api/notebooks/default/sources',
      json({ id: 'os-notes', path: folderDir }),
    )
    expect(dup.status).toBe(400)
    expect(await dup.json()).toEqual({
      error: 'Source id os-notes is already used in notebook operating-systems',
    })
    expect((await app.request(`${nb}/threads`, json({}))).status).toBe(201)

    const list = (await (await app.request('/api/notebooks')).json()) as NotebookDto[]
    expect(list.map((n) => [n.id, n.sources, n.chats])).toEqual([
      ['operating-systems', 1, 1],
      ['default', 0, 0],
    ])

    const defaultStatus = (await (
      await app.request('/api/notebooks/default/status')
    ).json()) as StatusDto
    expect(defaultStatus.sources).toEqual([])
    const hits = (await (await app.request(`${nb}/search?q=inodes`)).json()) as SearchHitDto[]
    expect(hits.map((h) => h.sourceId)).toEqual(['os-notes'])
    expect(await (await app.request('/api/notebooks/default/search?q=inodes')).json()).toEqual([])
    expect(await (await app.request('/api/notebooks/default/threads')).json()).toEqual([])

    expect((await app.request('/api/notebooks/nope/threads')).status).toBe(404)
    expect((await app.request('/api/notebooks/nope/status')).status).toBe(404)

    const renamed = await app.request(nb, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'OS' }),
    })
    expect(await renamed.json()).toMatchObject({ id: 'operating-systems', name: 'OS' })

    expect((await app.request(nb, { method: 'DELETE' })).status).toBe(200)
    expect((await app.request(nb, { method: 'DELETE' })).status).toBe(404)
    const after = (await (await app.request('/api/notebooks')).json()) as NotebookDto[]
    expect(after.map((n) => n.id)).toEqual(['default'])
    expect(existsSync(join(folderDir, 'a.md'))).toBe(true)

    db.close()
  })
})

describe('GET /api/files and ignore rules', () => {
  it('answers 404 for a gitignored file or .git internals, and serves tracked files', async () => {
    const db = openMemoryDb()
    const repo = await tempDir('corvus-test-files-ignored-')
    await git(repo, 'init')
    await writeFile(join(repo, '.gitignore'), '.env\n')
    await writeFile(join(repo, 'main.c'), 'int main(void) { return 0; }\n')
    await commitAll(repo, 'initial')
    await writeFile(join(repo, '.env'), 'OPENAI_API_KEY=sk-test\n')
    await addSource(db, { notebookId: 'default', id: 'demo', kind: 'git', rootPath: repo })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })

    for (const ref of ['demo:.env', 'demo:.git/config']) {
      const res = await app.request(`/api/files?ref=${encodeURIComponent(ref)}`)
      expect(res.status).toBe(404)
      expect(JSON.stringify(await res.json())).not.toContain('sk-test')
    }
    const ok = await app.request('/api/files?ref=demo:main.c')
    expect(ok.status).toBe(200)
  })
})

describe('GET /api/notebooks/:notebookId/files', () => {
  it('lists files and book sections across a notebook and filters by query', async () => {
    const db = openMemoryDb()
    const folder = await tempDir('corvus-test-nb-files-')
    const booksDir = await tempDir('corvus-test-nb-books-')
    await mkdir(join(folder, 'ch6'), { recursive: true })
    await writeFile(join(folder, 'ch6', 'load_buf.c'), 'int load_buf(void) { return 0; }\n')
    await writeFile(join(folder, 'README.md'), '# Notes\n')
    await addSource(db, { notebookId: 'default', id: 'sysprog', kind: 'folder', rootPath: folder })

    const text =
      '<!-- source: tlpi.pdf pdf-page: 113 book-page: 113 -->\n' +
      '# Chapter 6: Processes\n\nIntro.\n\n' +
      '<!-- source: tlpi.pdf pdf-page: 115 book-page: 115 -->\n' +
      '## Memory Layout of a Process\n\nText segment.\n'
    const built = buildBook({
      chapter: '06',
      transcription: {
        chapterFile: '06-processes.md',
        text,
        bytes: Buffer.from(text),
        figures: [],
      },
      title: 'TLPI',
      author: 'Kerrisk',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([])
    const bookRoot = await writeBook(booksDir, 'tlpi', built.files)
    await addSource(db, { notebookId: 'default', id: 'tlpi', kind: 'book', rootPath: bookRoot })

    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })

    const allRes = await app.request('/api/notebooks/default/files')
    expect(allRes.status).toBe(200)
    const all = (await allRes.json()) as {
      ref: string
      sourceKind: string
      title: string | null
      detail: string | null
    }[]
    expect(all).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ref: 'sysprog:ch6/load_buf.c',
          sourceKind: 'folder',
          title: null,
        }),
        expect.objectContaining({ ref: 'sysprog:README.md', sourceKind: 'folder', title: null }),
        expect.objectContaining({
          ref: 'tlpi:ch06/01-memory-layout-of-a-process.md',
          sourceKind: 'book',
          title: 'Memory Layout of a Process',
          detail: 'Ch. 6 · p. 115',
        }),
      ]),
    )

    const filteredRes = await app.request('/api/notebooks/default/files?q=layout')
    expect(filteredRes.status).toBe(200)
    const filtered = (await filteredRes.json()) as { ref: string }[]
    expect(filtered.map((f) => f.ref)).toEqual(['tlpi:ch06/01-memory-layout-of-a-process.md'])

    expect((await app.request('/api/notebooks/missing/files')).status).toBe(404)
    expect((await app.request('/api/notebooks/default/files?limit=0')).status).toBe(400)
  })

  it('proposes and applies agent-chosen section splits for a chapter without ## headings', async () => {
    const db = openMemoryDb()
    const booksDir = join(await tempDir('corvus-split-http-'), 'books')
    const text = [
      '# Chapter I',
      '',
      'Opening paragraph one.',
      '',
      'Opening paragraph two.',
      '',
      'Second scene begins here.',
      '',
      'Closing paragraph.',
      '',
    ].join('\n')
    const built = buildBook({
      chapter: '01',
      transcription: {
        chapterFile: '01-chapter-i.md',
        text,
        bytes: Buffer.from(text),
        figures: [],
      },
      title: 'Novel',
      author: 'Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([])
    const bookRoot = await writeBook(booksDir, 'novel', built.files)
    await addSource(db, { notebookId: 'default', id: 'novel', kind: 'book', rootPath: bookRoot })
    const body = built.split.sections[0]?.blocks ?? []
    expect(body).toHaveLength(4)

    const fakeProvider: ChatProvider = {
      id: 'fake',
      label: 'Fake',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: '' }),
      async *turn() {},
      async complete() {
        return {
          text: `<splits>${JSON.stringify([
            { block: body[0]?.id, title: 'Opening' },
            { block: body[2]?.id, title: 'Second scene' },
          ])}</splits>`,
          model: 'fake-1',
          costUsd: 0.01,
        }
      },
    }

    const app = createApp({
      db,
      booksDir,
      providers: [fakeProvider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const proposeRes = await app.request(
      '/api/notebooks/default/books/novel/chapters/ch01/splits/propose',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'fake' }),
      },
    )
    expect(proposeRes.status).toBe(200)
    const proposal = (await proposeRes.json()) as {
      splits: { block: string; title: string }[]
      model: string | null
      costUsd: number | null
    }
    expect(proposal).toEqual({
      splits: [
        { block: body[0]?.id, title: 'Opening' },
        { block: body[2]?.id, title: 'Second scene' },
      ],
      model: 'fake-1',
      costUsd: 0.01,
    })

    const applyRes = await app.request('/api/notebooks/default/books/novel/chapters/ch01/splits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ splits: proposal.splits }),
    })
    expect(applyRes.status).toBe(200)
    const applied = (await applyRes.json()) as {
      chapter: string
      sections: { file: string; title: string; generated?: boolean }[]
    }
    expect(applied.chapter).toBe('ch01')
    expect(applied.sections.map((s) => [s.file, s.title, s.generated])).toEqual([
      ['ch01/01-opening.md', 'Opening', true],
      ['ch01/02-second-scene.md', 'Second scene', true],
    ])

    // Reading the book back reflects the new sections in book.yaml.
    const bookRes = await app.request('/api/notebooks/default/books/novel')
    expect(bookRes.status).toBe(200)
    const bookDto = (await bookRes.json()) as {
      chapters: { sections: { file: string; title: string; generated?: boolean }[] }[]
    }
    expect(bookDto.chapters[0]?.sections.map((s) => [s.file, s.title, s.generated])).toEqual([
      ['ch01/01-opening.md', 'Opening', true],
      ['ch01/02-second-scene.md', 'Second scene', true],
    ])
    db.close()
  })
})
