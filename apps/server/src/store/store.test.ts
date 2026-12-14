import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { openDb, openMemoryDb } from './db.ts'
import { migrate } from './migrate.ts'

const LATEST = readdirSync(new URL('./migrations/', import.meta.url)).filter((name) =>
  name.endsWith('.sql'),
).length

describe('store', () => {
  it('fresh migrate sets user_version to the latest migration', () => {
    const db = new DatabaseSync(':memory:')
    migrate(db)
    const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(row.user_version).toBe(LATEST)
    db.close()
  })

  it('running migrate twice is a no-op', () => {
    const db = new DatabaseSync(':memory:')
    migrate(db)
    migrate(db)
    const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(row.user_version).toBe(LATEST)
    db.close()
  })

  it('0006 accepts file sources and keeps existing sources and their chunks', () => {
    const oldDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-'))
    try {
      const realDir = new URL('./migrations/', import.meta.url)
      for (const name of [
        '0001-initial.sql',
        '0002-thread-providers.sql',
        '0003-models.sql',
        '0004-effort-fast.sql',
        '0005-artifact-threads.sql',
      ]) {
        copyFileSync(new URL(name, realDir), join(oldDir, name))
      }
      const db = new DatabaseSync(':memory:')
      db.exec('PRAGMA foreign_keys = ON')
      migrate(db, pathToFileURL(`${oldDir}/`))
      db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('repo', 'git', '/r')").run()
      db.prepare(
        "INSERT INTO chunks (id, source_id, path, start_line, end_line, version, role, text) VALUES (1, 'repo', 'a.md', 1, 2, 'v', 'work', 'hello')",
      ).run()

      migrate(db)
      const count = db.prepare('SELECT count(*) AS n FROM chunks').get() as { n: number }
      expect(count.n).toBe(1)
      db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('notes', 'file', '/u')").run()
      const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }
      expect(fk.foreign_keys).toBe(1)
      // The rebuilt table still cascades.
      db.prepare("DELETE FROM sources WHERE id = 'repo'").run()
      const after = db.prepare('SELECT count(*) AS n FROM chunks').get() as { n: number }
      expect(after.n).toBe(0)
      db.close()
    } finally {
      rmSync(oldDir, { recursive: true, force: true })
    }
  })

  it('0007 retitles chats still named after a first message that saved a deck', () => {
    const oldDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-'))
    try {
      const realDir = new URL('./migrations/', import.meta.url)
      for (let n = 1; n <= 6; n++) {
        const name = [
          '0001-initial.sql',
          '0002-thread-providers.sql',
          '0003-models.sql',
          '0004-effort-fast.sql',
          '0005-artifact-threads.sql',
          '0006-file-sources.sql',
        ][n - 1]
        if (name) copyFileSync(new URL(name, realDir), join(oldDir, name))
      }
      const db = new DatabaseSync(':memory:')
      migrate(db, pathToFileURL(`${oldDir}/`))
      const ask = 'Make a flashcard deck on sysprog:exercises/chapter06/README.md.'
      const thread = db.prepare('INSERT INTO threads (id, title, created_at) VALUES (?, ?, ?)')
      const message = db.prepare(
        "INSERT INTO messages (thread_id, role, content, created_at) VALUES (?, 'user', ?, ?)",
      )
      const artifact = db.prepare(
        "INSERT INTO artifacts (id, kind, title, scope_json, payload_json, model, created_at, thread_id) VALUES (?, 'flashcards', ?, '{}', '{}', 'm', ?, ?)",
      )
      // Still auto-titled, deck saved in the first turn: retitled (and cut like any title).
      thread.run('e', 'Make a flashcard deck on…', 't0')
      message.run('e', ask, '2026-11-28T06:00:00Z')
      artifact.run('d4', 'Short deck', '2026-11-28T06:01:00Z', 'e')
      // An older title cut at 60 characters with no ellipsis.
      thread.run('a', ask.slice(0, 60), 't0')
      message.run('a', ask, '2026-11-28T06:00:00Z')
      artifact.run(
        'd1',
        'Chapter 6 notes: indirect blocks, disks, volumes, extents, superblocks',
        '2026-11-28T06:01:00Z',
        'a',
      )
      // Renamed by hand: left alone.
      thread.run('b', 'My deck chat', 't0')
      message.run('b', ask, '2026-11-28T06:00:00Z')
      artifact.run('d2', 'Deck two', '2026-11-28T06:01:00Z', 'b')
      // The deck came from a later turn: left alone.
      thread.run('c', 'Hello', 't0')
      message.run('c', 'Hello', '2026-11-28T06:00:00Z')
      message.run('c', ask, '2026-11-28T06:02:00Z')
      artifact.run('d3', 'Deck three', '2026-11-28T06:03:00Z', 'c')

      migrate(db)
      const titles = db.prepare('SELECT id, title FROM threads ORDER BY id').all()
      expect(titles).toEqual([
        { id: 'a', title: 'Chapter 6 notes: indirect blocks, disks, volumes, extents…' },
        { id: 'b', title: 'My deck chat' },
        { id: 'c', title: 'Hello' },
        { id: 'e', title: 'Short deck' },
      ])
      db.close()
    } finally {
      rmSync(oldDir, { recursive: true, force: true })
    }
  })

  it('0015 drops catalog asides and keeps the rest', () => {
    const oldDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-'))
    try {
      const realDir = new URL('./migrations/', import.meta.url)
      for (let n = 1; n <= 14; n++) {
        const name = readdirSync(realDir).find((f) => f.startsWith(String(n).padStart(4, '0')))
        if (name) copyFileSync(new URL(name, realDir), join(oldDir, name))
      }
      const db = new DatabaseSync(':memory:')
      db.exec('PRAGMA foreign_keys = ON')
      migrate(db, pathToFileURL(`${oldDir}/`))
      db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('bk', 'book', '/b')").run()
      const insert = db.prepare(
        `INSERT INTO asides (id, notebook_id, book_id, block_id, scope, kind, title, body,
           explorer_json, created_at, created_by)
         VALUES (?, 'default', 'bk', 'b123456', 'paragraph', 'explain', 't', 'b', ?, 'x', 'corvus')`,
      )
      insert.run('text', null)
      insert.run('catalog', '{"name":"disk-geometry","preset":{},"sentence":"s"}')

      migrate(db)
      const rows = db.prepare('SELECT id, explorer_id, source_thread_id FROM asides').all()
      expect(rows).toEqual([{ id: 'text', explorer_id: null, source_thread_id: null }])
      db.close()
    } finally {
      rmSync(oldDir, { recursive: true, force: true })
    }
  })

  it('0017 retitles chats named after a Reader passage ref', () => {
    const oldDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-'))
    try {
      const realDir = new URL('./migrations/', import.meta.url)
      for (let n = 1; n <= 16; n++) {
        const name = readdirSync(realDir).find((f) => f.startsWith(String(n).padStart(4, '0')))
        if (name) copyFileSync(new URL(name, realDir), join(oldDir, name))
      }
      const db = new DatabaseSync(':memory:')
      migrate(db, pathToFileURL(`${oldDir}/`))
      const ask =
        'About `book:ch06/09-statx.md#b1a2b3c` (The statx() System Call · p. 262 · ¶ b1a2b3c):\n\nWhy statx?'
      const thread = db.prepare('INSERT INTO threads (id, title, created_at) VALUES (?, ?, ?)')
      const message = db.prepare(
        "INSERT INTO messages (thread_id, role, content, created_at) VALUES (?, 'user', ?, 't')",
      )
      // Titled by the passage ref: retitled.
      thread.run('a', 'About `book:ch06/09-statx.md#b1a2b3c` (The statx()…', 't0')
      message.run('a', ask)
      // Renamed by hand: left alone.
      thread.run('b', 'statx notes', 't0')
      message.run('b', ask)
      // An ordinary first message: left alone.
      thread.run('c', 'Hello', 't0')
      message.run('c', 'Hello')

      migrate(db)
      const titles = db.prepare('SELECT id, title FROM threads ORDER BY id').all()
      expect(titles).toEqual([
        { id: 'a', title: 'The statx() System Call: Why statx?' },
        { id: 'b', title: 'statx notes' },
        { id: 'c', title: 'Hello' },
      ])
      db.close()
    } finally {
      rmSync(oldDir, { recursive: true, force: true })
    }
  })

  it('0018 adds the settings table and an unset notebook default, keeping notebooks', () => {
    const oldDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-'))
    try {
      const realDir = new URL('./migrations/', import.meta.url)
      for (let n = 1; n <= 17; n++) {
        const name = readdirSync(realDir).find((f) => f.startsWith(String(n).padStart(4, '0')))
        if (name) copyFileSync(new URL(name, realDir), join(oldDir, name))
      }
      const db = new DatabaseSync(':memory:')
      migrate(db, pathToFileURL(`${oldDir}/`))
      db.prepare("INSERT INTO notebooks (id, name, created_at) VALUES ('os', 'OS', 't0')").run()

      migrate(db)
      expect(db.prepare('SELECT id, default_model_json FROM notebooks ORDER BY id').all()).toEqual([
        { id: 'default', default_model_json: null },
        { id: 'os', default_model_json: null },
      ])
      expect(db.prepare('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 })
      db.close()
    } finally {
      rmSync(oldDir, { recursive: true, force: true })
    }
  })

  it('0020 checks each study log kind against its statuses', () => {
    const db = openMemoryDb()
    const insert = (id: string, kind: string, status: string | null) =>
      db
        .prepare(
          `INSERT INTO study_log (id, notebook_id, kind, title, body, status, created_at, updated_at)
           VALUES (?, 'default', ?, 't', '', ?, 't0', 't0')`,
        )
        .run(id, kind, status)
    insert('a', 'misconception', 'open')
    insert('b', 'exercise', 'in_progress')
    insert('c', 'insight', null)
    expect(() => insert('d', 'misconception', 'done')).toThrow(/CHECK/)
    expect(() => insert('e', 'decision', 'open')).toThrow(/CHECK/)
    expect(() => insert('f', 'exercise', null)).toThrow(/CHECK/)
    expect(() => insert('g', 'note', null)).toThrow(/CHECK/)
    db.close()
  })

  it('openDb on a temp dir creates corvus.db', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'corvus-test-'))
    try {
      const db = openDb(tempDir)
      const dbPath = join(tempDir, 'corvus.db')
      expect(existsSync(dbPath)).toBe(true)

      const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
      expect(row.user_version).toBe(LATEST)

      const journalMode = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
      expect(journalMode.journal_mode.toLowerCase()).toBe('wal')

      const foreignKeys = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }
      expect(foreignKeys.foreign_keys).toBe(1)

      db.close()
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('syncs chunks with chunks_fts and handles updates and cascade deletes', () => {
    const db = openMemoryDb()

    db.prepare(`
      INSERT INTO sources (id, kind, root_path)
      VALUES (?, ?, ?)
    `).run('src-1', 'git', '/path/to/repo')

    db.prepare(`
      INSERT INTO chunks (id, source_id, path, start_line, end_line, version, role, heading, text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      1,
      'src-1',
      'src/file.c',
      1,
      10,
      'v1',
      'work',
      'File Header',
      'struct stat sb;\nsb.st_ino = 42;\n',
    )

    const searchResult = db
      .prepare('SELECT rowid, text, path, heading FROM chunks_fts WHERE chunks_fts MATCH ?')
      .all('"st_ino"') as Array<{ rowid: number; text: string; path: string; heading: string }>

    expect(searchResult.length).toBe(1)
    expect(searchResult[0]?.rowid).toBe(1)
    expect(searchResult[0]?.path).toBe('src/file.c')

    db.prepare('UPDATE chunks SET text = ? WHERE id = ?').run(
      'struct stat sb;\nsb.st_dev = 99;\n',
      1,
    )

    const afterUpdateOld = db
      .prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?')
      .all('"st_ino"')
    expect(afterUpdateOld.length).toBe(0)

    const afterUpdateNew = db
      .prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?')
      .all('"st_dev"')
    expect(afterUpdateNew.length).toBe(1)

    db.prepare('DELETE FROM sources WHERE id = ?').run('src-1')

    const chunksCount = db.prepare('SELECT count(*) as count FROM chunks').get() as {
      count: number
    }
    expect(chunksCount.count).toBe(0)

    const ftsCount = db
      .prepare('SELECT count(*) as count FROM chunks_fts WHERE chunks_fts MATCH ?')
      .get('"st_dev"') as { count: number }
    expect(ftsCount.count).toBe(0)

    db.close()
  })

  it('0022 creates flashcard_schedule and cascades deletes from artifacts', () => {
    const db = openMemoryDb()
    db.prepare(
      `INSERT INTO artifacts (id, kind, title, scope_json, payload_json, model, created_at, notebook_id)
       VALUES ('d1', 'flashcards', 'Deck', '{}', '{"cards":[]}', 'm', '2026-12-05T00:00:00.000Z', 'default')`,
    ).run()
    db.prepare(
      `INSERT INTO flashcard_schedule
         (artifact_id, card_index, state, due_at, stability, difficulty, scheduled_days, learning_steps, reps, lapses, last_review_at, updated_at)
       VALUES ('d1', 0, 1, '2026-12-05T00:10:00.000Z', 2.3, 2.1, 0, 1, 1, 0, '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z')`,
    ).run()

    // Invalid state and negative card_index are rejected by CHECK constraints.
    expect(() =>
      db
        .prepare(
          `INSERT INTO flashcard_schedule (artifact_id, card_index, state, due_at, updated_at)
           VALUES ('d1', 1, 9, '2026-12-05T00:10:00.000Z', '2026-12-05T00:00:00.000Z')`,
        )
        .run(),
    ).toThrow()
    expect(() =>
      db
        .prepare(
          `INSERT INTO flashcard_schedule (artifact_id, card_index, state, due_at, updated_at)
           VALUES ('d1', -1, 0, '2026-12-05T00:10:00.000Z', '2026-12-05T00:00:00.000Z')`,
        )
        .run(),
    ).toThrow()

    // Deleting the artifact cascades into flashcard_schedule.
    db.prepare("DELETE FROM artifacts WHERE id = 'd1'").run()
    const remaining = db
      .prepare("SELECT count(*) AS count FROM flashcard_schedule WHERE artifact_id = 'd1'")
      .get() as { count: number }
    expect(remaining.count).toBe(0)
    db.close()
  })

  it('0023 adds revision and updated_at to artifacts and artifact_revision to attempts', () => {
    const db = openMemoryDb()
    db.prepare(
      `INSERT INTO artifacts (id, kind, title, scope_json, payload_json, model, created_at, notebook_id)
       VALUES ('q1', 'quiz', 'Quiz', '{}', '{"questions":[]}', 'm', '2026-12-05T00:00:00.000Z', 'default')`,
    ).run()
    db.prepare(
      `INSERT INTO attempts (artifact_id, answers_json, score, created_at)
       VALUES ('q1', '[0]', 1, '2026-12-05T01:00:00.000Z')`,
    ).run()

    const artifact = db
      .prepare("SELECT revision, updated_at FROM artifacts WHERE id = 'q1'")
      .get() as { revision: number; updated_at: string | null }
    expect(artifact).toEqual({ revision: 1, updated_at: null })

    const attempt = db
      .prepare("SELECT artifact_revision FROM attempts WHERE artifact_id = 'q1'")
      .get() as { artifact_revision: number }
    expect(attempt).toEqual({ artifact_revision: 1 })
    db.close()
  })

  it('0024 adds podcasts table cascading on notebook delete', () => {
    const db = openMemoryDb()
    db.prepare(
      "INSERT INTO notebooks (id, name, created_at) VALUES ('nb1', 'NB1', '2026-12-06T00:00:00.000Z')",
    ).run()
    db.prepare(
      `INSERT INTO podcasts
         (id, notebook_id, title, status, scope_json, options_json, created_at, updated_at)
       VALUES ('pod1', 'nb1', 'Episode 1', 'queued', '{}', '{}', '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')`,
    ).run()

    const row = db
      .prepare(
        "SELECT status, progress_done, progress_total, provenance_json FROM podcasts WHERE id = 'pod1'",
      )
      .get() as {
      status: string
      progress_done: number
      progress_total: number
      provenance_json: string
    }
    expect(row).toEqual({
      status: 'queued',
      progress_done: 0,
      progress_total: 0,
      provenance_json: '[]',
    })

    expect(() =>
      db
        .prepare(
          `INSERT INTO podcasts
             (id, notebook_id, title, status, scope_json, options_json, created_at, updated_at)
           VALUES ('pod2', 'nb1', 'Bad', 'bogus', '{}', '{}', '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')`,
        )
        .run(),
    ).toThrow()

    db.prepare("DELETE FROM notebooks WHERE id = 'nb1'").run()
    const count = db.prepare("SELECT COUNT(*) AS count FROM podcasts WHERE id = 'pod1'").get() as {
      count: number
    }
    expect(count.count).toBe(0)
    db.close()
  })

  it('0025 adds flashcard_reviews, checks ratings, and cascades from artifacts', () => {
    const db = openMemoryDb()
    db.prepare(
      `INSERT INTO artifacts (id, kind, title, scope_json, payload_json, model, created_at, notebook_id)
       VALUES ('d1', 'flashcards', 'Deck', '{}', '{"cards":[]}', 'm', '2026-12-05T00:00:00.000Z', 'default')`,
    ).run()
    const insert = db.prepare(
      `INSERT INTO flashcard_reviews (id, artifact_id, card_index, rating, reviewed_at, prior_json)
       VALUES (?, 'd1', 0, ?, '2026-12-05T00:00:00.000Z', NULL)`,
    )
    insert.run('r1', 'good')
    expect(() => insert.run('r2', 'meh')).toThrow()

    db.prepare("DELETE FROM artifacts WHERE id = 'd1'").run()
    const count = db.prepare('SELECT COUNT(*) AS count FROM flashcard_reviews').get() as {
      count: number
    }
    expect(count.count).toBe(0)
    db.close()
  })

  it('throws an error if migration numbering has duplicates', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-dup-'))
    try {
      writeFileSync(join(tempDir, '0001-a.sql'), 'CREATE TABLE a (id INT);')
      writeFileSync(join(tempDir, '0001-b.sql'), 'CREATE TABLE b (id INT);')

      const db = new DatabaseSync(':memory:')
      const dirUrl = pathToFileURL(tempDir.endsWith('/') ? tempDir : `${tempDir}/`)
      expect(() => migrate(db, dirUrl)).toThrow(/Duplicate migration number/)
      db.close()
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('throws an error if migration numbering has gaps', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-gap-'))
    try {
      writeFileSync(join(tempDir, '0001-a.sql'), 'CREATE TABLE a (id INT);')
      writeFileSync(join(tempDir, '0003-c.sql'), 'CREATE TABLE c (id INT);')

      const db = new DatabaseSync(':memory:')
      const dirUrl = pathToFileURL(tempDir.endsWith('/') ? tempDir : `${tempDir}/`)
      expect(() => migrate(db, dirUrl)).toThrow(/Migration numbering gap/)
      db.close()
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('refuses a database migrated by a newer Corvus and leaves it unchanged', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE future (id INTEGER PRIMARY KEY); PRAGMA user_version = ${LATEST + 1}`)
    expect(() => migrate(db)).toThrow(
      `newer Corvus (schema version ${LATEST + 1}; this Corvus knows up to ${LATEST})`,
    )
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: LATEST + 1 })
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).toEqual([
      { name: 'future' },
    ])
    db.close()
  })

  it('applies pending migrations together or not at all', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-atomic-'))
    try {
      writeFileSync(join(tempDir, '0001-a.sql'), 'CREATE TABLE a (id INT);')
      const db = new DatabaseSync(':memory:')
      const dirUrl = pathToFileURL(`${tempDir}/`)
      migrate(db, dirUrl)

      writeFileSync(join(tempDir, '0002-b.sql'), 'CREATE TABLE b (id INT);')
      writeFileSync(join(tempDir, '0003-c.sql'), 'CREATE TABLE a (id INT);')
      expect(() => migrate(db, dirUrl)).toThrow(/table a already exists/)
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 })
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).toEqual([
        { name: 'a' },
      ])
      db.close()
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('0026 re-indexes existing chunks so accents fold in search', () => {
    const oldDir = mkdtempSync(join(tmpdir(), 'corvus-migrations-'))
    try {
      const realDir = new URL('./migrations/', import.meta.url)
      for (const name of readdirSync(realDir)) {
        if (Number.parseInt(name, 10) < 26) copyFileSync(new URL(name, realDir), join(oldDir, name))
      }
      const db = new DatabaseSync(':memory:')
      migrate(db, pathToFileURL(`${oldDir}/`))
      db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('s', 'folder', '/s')").run()
      db.prepare(
        "INSERT INTO chunks (id, source_id, path, start_line, end_line, version, role, text) VALUES (1, 's', 'a.md', 1, 1, 'v', 'work', 'Le café')",
      ).run()
      const matches = (term: string) =>
        db.prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?').all(`"${term}"`).length
      expect(matches('cafe')).toBe(0)

      migrate(db)
      expect(matches('cafe')).toBe(1)
      db.prepare('DELETE FROM chunks WHERE id = 1').run()
      expect(matches('café')).toBe(0)
      db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES ('integrity-check')")
      db.close()
    } finally {
      rmSync(oldDir, { recursive: true, force: true })
    }
  })
})
