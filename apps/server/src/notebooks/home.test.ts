import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { saveProgress } from '../books/annotations.ts'
import { buildBook } from '../books/build.ts'
import { readBook } from '../books/meta.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { writeStudyLog } from '../study-log.ts'
import { agoLabel, chapterLabel, notebookHome } from './home.ts'

const NOW = new Date('2026-12-03T12:00:00Z')
const NOW_MS = NOW.getTime()

async function addTestBook(
  db: ReturnType<typeof openMemoryDb>,
  booksDir: string,
  id: string,
  title: string,
) {
  const text =
    '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n\n## The statx() System Call\n\nStat.\n'
  const built = buildBook({
    chapter: '06',
    transcription: { chapterFile: '06-files.md', text, bytes: Buffer.from(text), figures: [] },
    title,
    author: 'An Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(booksDir, id, built.files)
  await addSource(db, { notebookId: 'default', id, kind: 'book', rootPath: root })
  return built
}

async function commitAt(dir: string, iso: string, message: string) {
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '--date', iso, '-m', message)
}

function insertArtifact(
  db: ReturnType<typeof openMemoryDb>,
  opts: {
    id: string
    kind: 'quiz' | 'flashcards'
    title: string
    createdAt: string
    attempts?: string[]
  },
) {
  db.prepare(
    `INSERT INTO artifacts (id, kind, title, scope_json, payload_json, model, created_at, notebook_id)
     VALUES (?, ?, ?, '{"kind":"topic"}', '{}', 'm', ?, 'default')`,
  ).run(opts.id, opts.kind, opts.title, opts.createdAt)
  for (const at of opts.attempts ?? []) {
    db.prepare(
      `INSERT INTO attempts (artifact_id, answers_json, score, created_at) VALUES (?, '[]', 1, ?)`,
    ).run(opts.id, at)
  }
}

describe('notebook-home', () => {
  it('formats chapter labels and relative ages deterministically', () => {
    expect(chapterLabel('ch06')).toBe('Ch. 6')
    expect(chapterLabel('ch12')).toBe('Ch. 12')
    expect(chapterLabel('appendix')).toBe('appendix')

    expect(agoLabel('2026-12-03T12:00:00Z', NOW_MS)).toBe('today')
    expect(agoLabel('2026-12-04T12:00:00Z', NOW_MS)).toBe('today')
    expect(agoLabel('2026-11-29T12:00:00Z', NOW_MS)).toBe('4d ago')
    expect(agoLabel('2026-11-20T12:00:00Z', NOW_MS)).toBe('13d ago')
    expect(agoLabel('2026-11-19T12:00:00Z', NOW_MS)).toBe('2w ago')
    expect(agoLabel('2026-10-05T12:00:00Z', NOW_MS)).toBe('8w ago')
    expect(agoLabel('2026-10-04T12:00:00Z', NOW_MS)).toBe('2mo ago')
  })

  it('returns empty rows and suggestions for an empty notebook', async () => {
    const db = openMemoryDb()
    expect(await notebookHome(db, 'default', NOW)).toEqual({ rows: [], suggestions: [] })
    db.close()
  })

  it('breaks tag ties in priority order (confused > question > revisit) and notes multi-book counts', async () => {
    const db = openMemoryDb()
    const booksDir = join(await tempDir('corvus-home-tags-'), 'books')
    await addTestBook(db, booksDir, 'book-a', 'Book Alpha')
    await addTestBook(db, booksDir, 'book-b', 'Book Beta')

    const insert = (id: string, sourceId: string, tags: string[]) => {
      db.prepare(
        `INSERT INTO annotations (id, notebook_id, source_id, path, block_id, block_hash, tags_json, created_at, updated_at)
         VALUES (?, 'default', ?, 'ch06/01.md', 'b1', 'h', ?, '2026-12-01', '2026-12-01')`,
      ).run(id, sourceId, JSON.stringify(tags))
    }
    insert('a1', 'book-a', ['revisit'])
    insert('a2', 'book-a', ['revisit'])
    insert('a3', 'book-b', ['question'])
    insert('a4', 'book-a', ['question'])
    insert('a5', 'book-b', ['question'])

    const home = await notebookHome(db, 'default', NOW)
    expect(home.rows).toEqual([
      {
        kind: 'tagged',
        label: '3 passages tagged #question',
        detail: 'Most in Book Beta',
        tag: 'question',
        count: 3,
        bookId: 'book-b',
      },
    ])
    expect(home.suggestions).toEqual(['Explain my #question passages'])

    insert('a6', 'book-a', ['confused'])
    insert('a7', 'book-a', ['confused'])
    insert('a8', 'book-a', ['confused'])
    const tied = await notebookHome(db, 'default', NOW)
    expect(tied.rows[0]).toMatchObject({
      kind: 'tagged',
      tag: 'confused',
      count: 3,
      detail: 'Book Alpha',
      bookId: 'book-a',
    })
    db.close()
  })

  it('builds study log row for exercises-only and misconceptions', async () => {
    const db = openMemoryDb()
    await writeStudyLog(
      db,
      'default',
      [{ kind: 'exercise', title: 'Ex 5.1', exercise: '5.1', status: 'in_progress' }],
      {
        loadSource: () => Promise.reject(new Error('none')),
        threadId: null,
        requireRefs: false,
        dedupe: false,
      },
    )
    const exOnly = await notebookHome(db, 'default', NOW)
    expect(exOnly.rows).toEqual([
      {
        kind: 'studyLog',
        label: '1 exercise in progress',
        detail: 'Latest: Ex 5.1',
        misconceptions: 0,
        exercises: 1,
      },
    ])
    expect(exOnly.suggestions).toEqual(['Where am I with my exercises?'])
    db.close()
  })

  it('includes git repos with recent commits or uncommitted changes, sorted by recency and capped at 2', async () => {
    const db = openMemoryDb()

    const oldRepo = await tempDir('corvus-home-old-')
    await git(oldRepo, 'init')
    await writeFile(join(oldRepo, 'old.c'), 'int x;\n')
    await commitAt(oldRepo, '2026-11-01T12:00:00Z', 'Ancient commit')
    await addSource(db, { notebookId: 'default', id: 'old-repo', kind: 'git', rootPath: oldRepo })

    const recentA = await tempDir('corvus-home-ra-')
    await git(recentA, 'init')
    await writeFile(join(recentA, 'a.c'), 'int a;\n')
    await commitAt(recentA, '2026-12-01T12:00:00Z', 'Older recent')
    await addSource(db, { notebookId: 'default', id: 'repo-a', kind: 'git', rootPath: recentA })

    const recentB = await tempDir('corvus-home-rb-')
    await git(recentB, 'init')
    await writeFile(join(recentB, 'b.c'), 'int b;\n')
    await commitAt(recentB, '2026-12-02T12:00:00Z', 'Newer recent')
    await addSource(db, { notebookId: 'default', id: 'repo-b', kind: 'git', rootPath: recentB })

    const dirtyC = await tempDir('corvus-home-rc-')
    await git(dirtyC, 'init')
    await writeFile(join(dirtyC, 'c.c'), 'int c;\n')
    await commitAt(dirtyC, '2026-10-01T12:00:00Z', 'Old base')
    await writeFile(join(dirtyC, 'wip.c'), 'int wip;\n')
    await addSource(db, { notebookId: 'default', id: 'repo-c', kind: 'git', rootPath: dirtyC })

    const home = await notebookHome(db, 'default', NOW)
    expect(home.rows).toEqual([
      {
        kind: 'repo',
        label: 'repo-c: 1 uncommitted',
        detail: null,
        sourceId: 'repo-c',
        uncommitted: 1,
        commitsThisWeek: 0,
      },
      {
        kind: 'repo',
        label: 'repo-b: 1 commit this week',
        detail: 'Last commit: Newer recent',
        sourceId: 'repo-b',
        uncommitted: 0,
        commitsThisWeek: 1,
      },
    ])
    expect(home.suggestions).toEqual([
      'Walk me through my changes in repo-c',
      'Walk me through my changes in repo-b',
    ])
    db.close()
  })

  it('offers a quiz on a commit made in the last day, naming it', async () => {
    const db = openMemoryDb()
    const repo = await tempDir('corvus-home-quiz-')
    await git(repo, 'init')
    await writeFile(join(repo, 'ex.c'), 'int ex;\n')
    await commitAt(repo, '2026-12-01T12:00:00Z', 'Start exercise 6.1')
    await writeFile(join(repo, 'ex.c'), 'int ex = 2;\n')
    await commitAt(
      repo,
      '2026-12-03T09:30:00Z',
      'Finish exercise 6.2: buffered reads with a ring buffer that wraps around twice',
    )
    await addSource(db, { notebookId: 'default', id: 'sysprog', kind: 'git', rootPath: repo })

    const home = await notebookHome(db, 'default', NOW)
    expect(home.suggestions).toEqual([
      'Quiz me on my commit "Finish exercise 6.2: buffered reads with a ring buffer that…" in sysprog',
    ])

    const nextDay = await notebookHome(db, 'default', new Date('2026-12-04T12:00:00Z'))
    expect(nextDay.suggestions).toEqual(['Walk me through my changes in sysprog'])
    db.close()
  })

  it('picks review rows in priority order: due (> 3d), then new, then stale', async () => {
    const db = openMemoryDb()
    const folder = await tempDir('corvus-home-rev-')
    await writeFile(join(folder, 'notes.md'), 'v1\n')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folder })

    insertArtifact(db, {
      id: 'd-stale',
      kind: 'flashcards',
      title: 'Stale Deck',
      createdAt: '2026-12-01T00:00:00Z',
      attempts: ['2026-12-02T12:00:00Z'],
    })
    db.prepare(
      `INSERT INTO provenance (artifact_id, source_id, path, version) VALUES ('d-stale', 'notes', 'notes.md', 'old-version')`,
    ).run()

    let home = await notebookHome(db, 'default', NOW)
    expect(home.rows).toEqual([
      {
        kind: 'review',
        label: 'Deck "Stale Deck" · sources changed',
        detail: 'Last taken 1d ago',
        artifactId: 'd-stale',
        reason: 'stale',
      },
    ])
    expect(home.suggestions).toEqual([])

    insertArtifact(db, {
      id: 'd-new',
      kind: 'flashcards',
      title: 'New Deck',
      createdAt: '2026-12-02T00:00:00Z',
    })
    home = await notebookHome(db, 'default', NOW)
    expect(home.rows).toEqual([
      {
        kind: 'review',
        label: 'Deck "New Deck" · not studied yet',
        detail: null,
        artifactId: 'd-new',
        reason: 'new',
      },
    ])

    insertArtifact(db, {
      id: 'd-due',
      kind: 'flashcards',
      title: 'Memory Deck',
      createdAt: '2026-11-20T00:00:00Z',
      attempts: ['2026-11-29T11:59:59Z'],
    })
    home = await notebookHome(db, 'default', NOW)
    expect(home.rows).toEqual([
      {
        kind: 'review',
        label: 'Deck "Memory Deck" · last taken 4d ago',
        detail: null,
        artifactId: 'd-due',
        reason: 'due',
      },
    ])
    expect(home.suggestions).toEqual(['Make me a quick quiz from "Memory Deck"'])
    db.close()
  })

  it('caps rows at 4 in fixed order, dropping review when continue + tagged + studyLog + repo fill all 4 slots', async () => {
    const db = openMemoryDb()
    const booksDir = join(await tempDir('corvus-home-cap-'), 'books')
    await addTestBook(db, booksDir, 'book-1', 'Systems')
    const book = await readBook(await loadSource(db, 'book-1'))
    const chapter = book.chapters[0]
    const section = chapter?.sections[0]
    if (!chapter || !section) throw new Error('Expected chapter and section')
    saveProgress(db, 'default', 'book-1', chapter.id, { file: section.file, block: section.block })

    db.prepare(
      `INSERT INTO annotations (id, notebook_id, source_id, path, block_id, block_hash, tags_json, created_at, updated_at)
       VALUES ('a1', 'default', 'book-1', ?, ?, 'h', '["confused"]', '2026-12-01', '2026-12-01')`,
    ).run(section.file, section.block)

    await writeStudyLog(
      db,
      'default',
      [{ kind: 'misconception', title: 'Confuses fork and exec' }],
      {
        loadSource: () => Promise.reject(new Error('none')),
        threadId: null,
        requireRefs: false,
        dedupe: false,
      },
    )

    const repoDir = await tempDir('corvus-home-cap-git-')
    await git(repoDir, 'init')
    await writeFile(join(repoDir, 'a.c'), 'int a;\n')
    await addSource(db, { notebookId: 'default', id: 'lab', kind: 'git', rootPath: repoDir })

    insertArtifact(db, {
      id: 'q1',
      kind: 'quiz',
      title: 'Skipped Quiz',
      createdAt: '2026-12-01T00:00:00Z',
    })

    const home = await notebookHome(db, 'default', NOW)
    expect(home.rows.map((r) => r.kind)).toEqual(['continue', 'tagged', 'studyLog', 'repo'])
    expect(home.suggestions).toHaveLength(4)
    db.close()
  })
})
