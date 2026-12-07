import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NotebookDto, NotebookHomeDto, NotebookOverviewDto } from '@corvus/shared/notebooks'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { saveProgress } from '../books/annotations.ts'
import { buildBook } from '../books/build.ts'
import { agoLabel, chapterLabel } from '../notebooks/home.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource } from '../registry.ts'
import { writeBook } from '../sources/index.ts'
import { openMemoryDb } from '../store/index.ts'
import { writeStudyLog } from '../study-log.ts'
import { createApp } from './app.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9])
const NOW = Date.parse('2026-12-03T12:00:00Z')

async function setup() {
  const db = openMemoryDb()
  const dataDir = await tempDir('corvus-home-')
  const notebooksDir = join(dataDir, 'notebooks')
  const app = createApp({
    db,
    providers: [],
    watchers: new Map(),
    startWatcher: async () => {},
    booksDir: join(dataDir, 'books'),
    uploadsDir: join(dataDir, 'uploads'),
    notebooksDir,
  })
  return { db, app, dataDir, notebooksDir }
}

async function addTheBook(db: ReturnType<typeof openMemoryDb>, dataDir: string) {
  const text =
    '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n\n## The statx() System Call\n\nStat.\n'
  const built = buildBook({
    chapter: '06',
    transcription: { chapterFile: '06-files.md', text, bytes: Buffer.from(text), figures: [] },
    title: 'The Book',
    author: 'An Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(join(dataDir, 'books'), 'the-book', built.files)
  await addSource(db, { notebookId: 'default', id: 'the-book', kind: 'book', rootPath: root })
  return built
}

function insertArtifact(
  db: ReturnType<typeof openMemoryDb>,
  id: string,
  title: string,
  createdAt: string,
  attempts: string[] = [],
) {
  db.prepare(
    `INSERT INTO artifacts (id, kind, title, scope_json, payload_json, model, created_at, notebook_id)
     VALUES (?, 'quiz', ?, '{"kind":"topic"}', '{"questions":[]}', 'm', ?, 'default')`,
  ).run(id, title, createdAt)
  for (const at of attempts) {
    db.prepare(
      `INSERT INTO attempts (artifact_id, answers_json, score, created_at) VALUES (?, '[]', 1, ?)`,
    ).run(id, at)
  }
}

describe('notebook cover', () => {
  it('uploads, serves, replaces and removes a cover under the data dir', async () => {
    const { app, notebooksDir } = await setup()
    const empty = (await (await app.request('/api/notebooks')).json()) as NotebookDto[]
    expect(empty[0]?.coverUrl).toBeNull()

    const up = await app.request('/api/notebooks/default/cover', { method: 'POST', body: PNG })
    expect(up.status).toBe(200)
    const withCover = (await up.json()) as NotebookDto
    expect(withCover.coverUrl).toMatch(/^\/api\/notebooks\/default\/cover\?v=/)
    expect(existsSync(join(notebooksDir, 'default', 'cover.png'))).toBe(true)

    const served = await app.request(withCover.coverUrl ?? '')
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect(served.headers.get('cache-control')).toContain('immutable')
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG)

    const replaced = (await (
      await app.request('/api/notebooks/default/cover', { method: 'POST', body: JPEG })
    ).json()) as NotebookDto
    expect(replaced.coverUrl).not.toBe(withCover.coverUrl)
    expect(existsSync(join(notebooksDir, 'default', 'cover.png'))).toBe(false)
    expect(existsSync(join(notebooksDir, 'default', 'cover.jpg'))).toBe(true)

    const removed = await app.request('/api/notebooks/default/cover', { method: 'DELETE' })
    expect(((await removed.json()) as NotebookDto).coverUrl).toBeNull()
    expect(existsSync(join(notebooksDir, 'default', 'cover.jpg'))).toBe(false)
    expect((await app.request('/api/notebooks/default/cover')).status).toBe(404)
  })

  it('refuses a non-image, an oversized image and an unknown notebook', async () => {
    const { app } = await setup()
    const text = await app.request('/api/notebooks/default/cover', {
      method: 'POST',
      body: 'hello',
    })
    expect(text.status).toBe(400)
    const big = new Uint8Array(5 * 1024 * 1024 + 1)
    big.set(PNG)
    const tooBig = await app.request('/api/notebooks/default/cover', { method: 'POST', body: big })
    expect(tooBig.status).toBe(413)
    const missing = await app.request('/api/notebooks/nope/cover', { method: 'POST', body: PNG })
    expect(missing.status).toBe(404)
  })

  it('removes the notebook folder when the notebook is deleted', async () => {
    const { db, app, notebooksDir } = await setup()
    createNotebook(db, { name: 'Operating systems', id: 'os' })
    await app.request('/api/notebooks/os/cover', { method: 'POST', body: PNG })
    expect(existsSync(join(notebooksDir, 'os'))).toBe(true)
    expect((await app.request('/api/notebooks/os', { method: 'DELETE' })).status).toBe(200)
    expect(existsSync(join(notebooksDir, 'os'))).toBe(false)
  })
})

describe('notebook overview over HTTP', () => {
  it('omits the overview cleanly without a provider', async () => {
    const { app } = await setup()
    const res = await app.request('/api/notebooks/default/overview')
    expect(res.status).toBe(200)
    expect((await res.json()) as NotebookOverviewDto).toMatchObject({
      text: null,
      available: false,
    })
  })
})

describe('notebook home', () => {
  it('is empty for an empty notebook', async () => {
    const { app } = await setup()
    const home = (await (
      await app.request('/api/notebooks/default/home')
    ).json()) as NotebookHomeDto
    expect(home).toEqual({ rows: [], suggestions: [] })
  })

  it('returns continue, tagged, repo and review rows with suggestions', async () => {
    const { db, app, dataDir } = await setup()
    await addTheBook(db, dataDir)
    // Read §2 of chapter 6.
    const sections = (await (
      await app.request('/api/notebooks/default/books/the-book')
    ).json()) as {
      chapters: { id: string; sections: { file: string; slug: string; block: string }[] }[]
    }
    const chapter = sections.chapters[0]
    const second = chapter?.sections[1]
    expect(second).toBeDefined()
    if (!chapter || !second) return
    saveProgress(db, 'default', 'the-book', chapter.id, { file: second.file, block: second.block })

    for (const [i, tags] of [['confused'], ['confused', 'key'], ['revisit']].entries()) {
      db.prepare(
        `INSERT INTO annotations (id, notebook_id, source_id, path, block_id, block_hash, tags_json,
           created_at, updated_at) VALUES (?, 'default', 'the-book', ?, ?, 'h', ?, ?, ?)`,
      ).run(`a${i}`, second.file, second.block, JSON.stringify(tags), '2026-12-01', '2026-12-01')
    }

    const dir = await tempDir('corvus-home-git-')
    await git(dir, 'init')
    await writeFile(join(dir, 'a.c'), 'int a;\n')
    await commitAll(dir, 'First')
    await writeFile(join(dir, 'b.c'), 'int b;\n')
    await addSource(db, { notebookId: 'default', id: 'sysprog', kind: 'git', rootPath: dir })

    insertArtifact(db, 'q-old', 'Ch. 6 (v2)', '2026-11-20T00:00:00Z', ['2026-11-29T10:00:00Z'])
    insertArtifact(db, 'q-new', 'Fresh', '2026-12-02T00:00:00Z')

    const home = (await (
      await app.request('/api/notebooks/default/home')
    ).json()) as NotebookHomeDto
    expect(home.rows.map((r) => r.kind)).toEqual(['continue', 'tagged', 'repo', 'review'])
    const [reading, tagged, repoRow, review] = home.rows
    expect(reading).toMatchObject({
      label: 'Continue: Ch. 6 §2 The statx() System Call',
      bookId: 'the-book',
      chapter: chapter.id,
      section: second.slug,
      block: second.block,
      progress: 0.5,
    })
    expect(tagged).toMatchObject({ label: '2 passages tagged #confused', tag: 'confused' })
    expect(repoRow?.label).toMatch(/^sysprog: 1 uncommitted · 1 commit this week$/)
    expect(review).toMatchObject({ artifactId: 'q-old', reason: 'due' })
    expect(review?.label).toMatch(/^Quiz "Ch\. 6 \(v2\)" · last taken \d+d ago$/)
    expect(home.suggestions).toEqual([
      'Quiz me on §2 The statx() System Call',
      'Explain my #confused passages',
      'Walk me through my changes in sysprog',
    ])
  })

  it('adds one study log row with a review suggestion', async () => {
    const { db, app } = await setup()
    const written = await writeStudyLog(
      db,
      'default',
      [
        { kind: 'misconception', title: 'Thinks fork copies threads' },
        { kind: 'misconception', title: 'Confuses st_ino with fd' },
        { kind: 'exercise', title: 'Ex 5.2', exercise: '5.2', status: 'in_progress' },
        { kind: 'exercise', title: 'Ex 5.3', exercise: '5.3', status: 'done' },
      ],
      {
        loadSource: () => Promise.reject(new Error('none')),
        threadId: null,
        requireRefs: false,
        dedupe: false,
      },
    )
    expect(written.ok).toBe(true)
    const home = (await (
      await app.request('/api/notebooks/default/home')
    ).json()) as NotebookHomeDto
    expect(home.rows).toEqual([
      {
        kind: 'studyLog',
        label: '2 open misconceptions · 1 exercise in progress',
        detail: expect.stringMatching(/^Latest: /),
        misconceptions: 2,
        exercises: 1,
      },
    ])
    expect(home.suggestions).toEqual(['Review my open misconceptions'])
  })

  it('labels chapters and ages', () => {
    expect(chapterLabel('ch06')).toBe('Ch. 6')
    expect(chapterLabel('intro')).toBe('intro')
    expect(agoLabel('2026-11-29T12:00:00Z', NOW)).toBe('4d ago')
    expect(agoLabel('2026-12-03T08:00:00Z', NOW)).toBe('today')
    expect(agoLabel('2026-11-05T12:00:00Z', NOW)).toBe('4w ago')
  })
})
