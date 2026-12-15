import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ApiError } from '@corvus/shared/common'
import type {
  FileDto,
  IndexResultDto,
  ListDto,
  PullResultDto,
  SearchHitDto,
  SourceDto,
} from '@corvus/shared/sources'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { buildBook } from '../books/build.ts'
import { indexSource } from '../index/indexer.ts'
import { createIngestRunner } from '../ingest/pdf.ts'
import { addSource, getSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { cloneRepo } from '../sources/remote.ts'
import { openMemoryDb } from '../store/db.ts'
import type { Watcher } from '../watch/watcher.ts'
import { createTestApp } from './app.fixtures.ts'
import { createApp } from './app.ts'

describe('HTTP sources, files, list, and search routes', () => {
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

  it('clones only public https repositories and pulls only clones', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-repos-')
    await writeFile(join(dataDir, 'corvus.db'), '', 'utf8')
    const base = { db, providers: [], watchers: new Map(), startWatcher: async () => {} }
    const send = (app: ReturnType<typeof createApp>, path: string, body: unknown = {}) =>
      app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const clone = { id: 'ostep', url: 'https://github.com/someone/ostep.git' }
    expect(
      (await send(createApp(base), '/api/notebooks/default/sources/clone', clone)).status,
    ).toBe(503)

    const app = createApp({ ...base, reposDir: join(dataDir, 'repos') })
    const notHttps = await send(app, '/api/notebooks/default/sources/clone', {
      id: 'ostep',
      url: 'http://github.com/someone/ostep.git',
    })
    expect(notHttps.status).toBe(400)
    expect(await notHttps.json()).toEqual({
      error: 'Only https repository addresses can be cloned',
    })
    expect((await send(app, '/api/notebooks/default/sources/clone', { id: 'ostep' })).status).toBe(
      400,
    )
    expect((await send(app, '/api/sources/ostep/pull')).status).toBe(404)

    const origin = await tempDir('corvus-upstream-')
    await git(origin, 'init', '-q', '-b', 'main')
    await writeFile(join(origin, 'notes.md'), '# Notes\n\nInodes.\n', 'utf8')
    await commitAll(origin, 'First')
    const root = await cloneRepo(join(dataDir, 'repos'), 'ostep', origin)
    await addSource(db, {
      id: 'ostep',
      notebookId: 'default',
      kind: 'git',
      rootPath: root,
      config: { readOnly: true, remote: { url: origin, pulledAt: '2026-12-15T09:00:00.000Z' } },
    })
    await writeFile(join(origin, 'ch2.md'), '# Chapter 2\n\nPipes.\n', 'utf8')
    const head = await commitAll(origin, 'Second')
    const pulled = await send(app, '/api/sources/ostep/pull')
    expect(pulled.status).toBe(200)
    const body = (await pulled.json()) as PullResultDto
    expect(body).toMatchObject({ changed: true, head, index: { added: 2 } })

    const sources = (await (
      await app.request('/api/notebooks/default/sources')
    ).json()) as SourceDto[]
    expect(sources[0]).toMatchObject({
      id: 'ostep',
      editable: false,
      remote: { url: origin, pulledAt: body.pulledAt, error: null },
    })

    const dir = await tempDir('corvus-notes-')
    await addSource(db, { id: 'notes', notebookId: 'default', kind: 'folder', rootPath: dir })
    expect((await send(app, '/api/sources/notes/pull')).status).toBe(400)
    db.close()
  })

  it('uploads a Markdown file as a file source, serves it, and deletes its copy on remove', async () => {
    const dataDir = await tempDir('corvus-uploads-')
    const uploadsDir = join(dataDir, 'uploads')
    const startedWatchers: string[] = []
    const { db, app } = createTestApp({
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

  it('keeps the source that wins when an upload of the same id loses the race', async () => {
    for (const wait of [0, 1, 2]) {
      const uploadsDir = join(await tempDir('corvus-upload-race-'), 'uploads')
      const folder = await tempDir('corvus-upload-race-src-')
      await writeFile(join(folder, 'a.md'), '# A\n')
      const { db, app } = createTestApp({ startWatcher: async () => {}, uploadsDir })
      const post = (path: string, body: unknown) =>
        app.request(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })

      const [upload, added] = await Promise.all([
        post('/api/notebooks/default/sources/upload', { id: 'x', name: 'n.md', text: '# n' }),
        new Promise((done) => setTimeout(done, wait)).then(() =>
          post('/api/notebooks/default/sources', { id: 'x', path: folder }),
        ),
      ])

      const statuses = [upload.status, added.status].sort()
      expect(statuses).toEqual([201, 400])
      const record = getSource(db, 'x')
      expect(record?.kind).toBe(added.status === 201 ? 'folder' : 'file')
      expect(existsSync(join(uploadsDir, 'x'))).toBe(record?.kind === 'file')
      db.close()
    }
  })

  it('adds one of two uploads of the same id and replaces a folder left behind', async () => {
    const uploadsDir = join(await tempDir('corvus-upload-twice-'), 'uploads')
    await mkdir(join(uploadsDir, 'x'), { recursive: true })
    await writeFile(join(uploadsDir, 'x', 'stale.md'), '# Stale\n')
    const { db, app } = createTestApp({ startWatcher: async () => {}, uploadsDir })
    const upload = (name: string) =>
      app.request('/api/notebooks/default/sources/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'x', name, text: `# ${name}` }),
      })

    const [first, second] = await Promise.all([upload('one.md'), upload('two.md')])
    expect([first.status, second.status]).toEqual([201, 400])
    expect(await readdir(join(uploadsDir, 'x'))).toEqual(['one.md'])
    expect(((await second.json()) as ApiError).error).toBe('Source already exists: x')
    db.close()
  })

  it('keeps watching a source whose delete is refused', async () => {
    const upload = await tempDir('corvus-refused-delete-')
    await writeFile(join(upload, 'notes.md'), '# Notes\n')
    let closed = false
    const watchers = new Map<string, Watcher>([
      [
        'notes',
        {
          close: async () => {
            closed = true
          },
          idle: async () => {},
        },
      ],
    ])
    const { db, app } = createTestApp({ watchers })
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'file', rootPath: upload })

    const res = await app.request('/api/sources/notes', { method: 'DELETE' })
    expect(res.status).toBe(503)
    expect(closed).toBe(false)
    expect(watchers.has('notes')).toBe(true)
    db.close()
  })

  it('handles add source (validation error, success indexes and calls startWatcher), delete, and reindex', async () => {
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

    const { db, app } = createTestApp({
      watchers,
      startWatcher: async (id) => {
        startedWatchers.push(id)
        watchers.set(id, fakeWatcher)
      },
    })

    const badRes = await app.request('/api/notebooks/default/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'INVALID_ID!', path: srcDir }),
    })
    expect(badRes.status).toBe(400)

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

    const relRes = await post({ id: 'rel', path: 'docs' })
    expect(relRes.status).toBe(400)
    expect(((await relRes.json()) as ApiError).error).toMatch(/absolute path/)

    const tildeRes = await post({ id: 'tilde', path: '~/corvus-no-such-dir-xyz' })
    expect(((await tildeRes.json()) as ApiError).error).toMatch(
      /^Path does not exist: \/.*\/corvus-no-such-dir-xyz$/,
    )

    const otherDir = await tempDir('corvus-add-file-')
    await writeFile(join(otherDir, 'note.md'), '# Note\n')
    const fileRes = await post({ id: 'a-file', path: join(otherDir, 'note.md') })
    expect(fileRes.status).toBe(400)
    expect(((await fileRes.json()) as ApiError).error).toMatch(/Not a directory/)
    expect((await app.request('/api/sources/a-file/index', { method: 'POST' })).status).toBe(404)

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

    const reindexRes = await app.request('/api/sources/my-src/index', { method: 'POST' })
    expect(reindexRes.status).toBe(200)
    const reindexResult = (await reindexRes.json()) as IndexResultDto
    expect(reindexResult.unchanged).toBe(1)
    expect(reindexResult.durationMs).toBeGreaterThanOrEqual(0)

    const delRes = await app.request('/api/sources/my-src', { method: 'DELETE' })
    expect(delRes.status).toBe(200)
    expect(watcherClosed).toBe(true)
    expect(watchers.has('my-src')).toBe(false)

    const delMissing = await app.request('/api/sources/my-src', { method: 'DELETE' })
    expect(delMissing.status).toBe(404)

    db.close()
  })

  it('reads files with and without range, and rejects .. ref with 400 without leaking absolute paths', async () => {
    const srcDir = await tempDir('corvus-files-')
    await writeFile(join(srcDir, 'sample.txt'), 'line1\nline2\nline3\nline4\nline5\n')
    const { db, app } = createTestApp()

    await addSource(db, {
      notebookId: 'default',
      id: 'test-src',
      kind: 'folder',
      rootPath: srcDir,
    })

    const fullRes = await app.request('/api/files?ref=test-src:sample.txt')
    expect(fullRes.status).toBe(200)
    const fullDto = (await fullRes.json()) as FileDto
    expect(fullDto.ref).toBe('test-src:sample.txt')
    expect(fullDto.sourceId).toBe('test-src')
    expect(fullDto.path).toBe('sample.txt')
    expect(fullDto.text).toBe('line1\nline2\nline3\nline4\nline5\n')
    expect(fullDto.totalLines).toBe(5)
    expect(fullDto.range).toBeNull()

    const rangeRes = await app.request(
      `/api/files?ref=${encodeURIComponent('test-src:sample.txt#L2-4')}`,
    )
    expect(rangeRes.status).toBe(200)
    const rangeDto = (await rangeRes.json()) as FileDto
    expect(rangeDto.range).toEqual({ start: 2, end: 4 })
    expect(rangeDto.text).toBe('line1\nline2\nline3\nline4\nline5\n')
    expect(rangeDto.totalLines).toBe(5)

    const dotDotRes = await app.request('/api/files?ref=test-src:../outside.txt')
    expect(dotDotRes.status).toBe(400)
    const errBody = await dotDotRes.text()
    expect(errBody).not.toContain(srcDir)
    expect(errBody).not.toContain('/home')
    expect(errBody).not.toContain('/tmp')

    const missingRes = await app.request('/api/files?ref=test-src:missing.txt')
    expect(missingRes.status).toBe(404)

    const unknownSrcRes = await app.request('/api/files?ref=unknown:sample.txt')
    expect(unknownSrcRes.status).toBe(404)

    db.close()
  })

  it('lists immediate children at source root or subdirectory', async () => {
    const srcDir = await tempDir('corvus-list-')
    await mkdir(join(srcDir, 'sub'), { recursive: true })
    await writeFile(join(srcDir, 'root.txt'), 'root file\n')
    await writeFile(join(srcDir, 'sub', 'nested.txt'), 'nested file\n')
    const { db, app } = createTestApp()

    await addSource(db, { notebookId: 'default', id: 'src', kind: 'folder', rootPath: srcDir })

    const rootRes = await app.request('/api/list?ref=src:')
    expect(rootRes.status).toBe(200)
    const rootDto = (await rootRes.json()) as ListDto
    expect(rootDto.ref).toBe('src:')
    expect(rootDto.entries).toEqual([
      { name: 'sub', path: 'sub', kind: 'dir' },
      { name: 'root.txt', path: 'root.txt', kind: 'file', size: 10 },
    ])

    const subRes = await app.request('/api/list?ref=src:sub')
    expect(subRes.status).toBe(200)
    const subDto = (await subRes.json()) as ListDto
    expect(subDto.entries).toEqual([
      { name: 'nested.txt', path: 'sub/nested.txt', kind: 'file', size: 12 },
    ])

    const badRes = await app.request('/api/list?ref=src:../')
    expect(badRes.status).toBe(400)

    db.close()
  })

  it('searches indexed sources with optional filters', async () => {
    const srcDir = await tempDir('corvus-search-')
    await writeFile(
      join(srcDir, 'doc.md'),
      '# Search Testing\nThis is a unique keyword zebra999.\n',
    )
    const { db, app } = createTestApp()

    const src = await addSource(db, {
      notebookId: 'default',
      id: 'search-src',
      kind: 'folder',
      rootPath: srcDir,
    })
    await indexSource(db, src)

    const res = await app.request('/api/notebooks/default/search?q=zebra999')
    expect(res.status).toBe(200)
    const hits = (await res.json()) as SearchHitDto[]
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]?.sourceId).toBe('search-src')
    expect(hits[0]?.path).toBe('doc.md')
    expect(hits[0]?.snippet).toContain('zebra999')

    const badRole = await app.request('/api/notebooks/default/search?q=test&role=invalid_role')
    expect(badRole.status).toBe(400)

    db.close()
  })
})

describe('GET /api/files and ignore rules', () => {
  it('answers 404 for a gitignored file or .git internals, and serves tracked files', async () => {
    const repo = await tempDir('corvus-test-files-ignored-')
    await git(repo, 'init')
    await writeFile(join(repo, '.gitignore'), '.env\n')
    await writeFile(join(repo, 'main.c'), 'int main(void) { return 0; }\n')
    await commitAll(repo, 'initial')
    await writeFile(join(repo, '.env'), 'OPENAI_API_KEY=sk-test\n')
    const { db, app } = createTestApp()
    await addSource(db, { notebookId: 'default', id: 'demo', kind: 'git', rootPath: repo })

    for (const ref of ['demo:.env', 'demo:.git/config']) {
      const res = await app.request(`/api/files?ref=${encodeURIComponent(ref)}`)
      expect(res.status).toBe(404)
      expect(JSON.stringify(await res.json())).not.toContain('sk-test')
    }
    const ok = await app.request('/api/files?ref=demo:main.c')
    expect(ok.status).toBe(200)
    db.close()
  })
})

describe('GET /api/notebooks/:notebookId/files', () => {
  it('lists files and book sections across a notebook and filters by query', async () => {
    const folder = await tempDir('corvus-test-nb-files-')
    const booksDir = await tempDir('corvus-test-nb-books-')
    await mkdir(join(folder, 'ch6'), { recursive: true })
    await writeFile(join(folder, 'ch6', 'load_buf.c'), 'int load_buf(void) { return 0; }\n')
    await writeFile(join(folder, 'README.md'), '# Notes\n')
    const { db, app } = createTestApp()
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
    db.close()
  })
})
