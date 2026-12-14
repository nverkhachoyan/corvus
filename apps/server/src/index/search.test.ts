import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { createFolderSource } from '../sources/folder.ts'
import { openMemoryDb } from '../store/db.ts'
import { indexSource } from './indexer.ts'
import { buildFtsQuery, cleanSnippet, search, shortTerms, shortTermsNotice } from './search.ts'

const openDbs: DatabaseSync[] = []

function makeDb(): DatabaseSync {
  const db = openMemoryDb()
  openDbs.push(db)
  return db
}

afterEach(async () => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
})

describe('buildFtsQuery', () => {
  it('preserves identifiers and paths containing _, -, ., / while dropping short terms and stopwords', () => {
    expect(buildFtsQuery('st_ino', 'all')).toBe('"st_ino"')
    expect(buildFtsQuery('load_buf trailing partial record', 'all')).toBe(
      '"load_buf" AND "trailing" AND "partial" AND "record"',
    )
    expect(buildFtsQuery('cp1_extended chapter06/README.md', 'any')).toBe(
      '"cp1_extended" OR "chapter06/readme.md"',
    )
    expect(buildFtsQuery('which chapter 5 exercises did I skip?', 'all')).toBe(
      '"chapter" AND "exercises" AND "skip"',
    )
    expect(buildFtsQuery('foo-bar.c, FOO-BAR.C', 'all')).toBe('"foo-bar.c"')
  })

  it('returns null when no usable terms remain', () => {
    expect(buildFtsQuery('', 'all')).toBeNull()
    expect(buildFtsQuery('   ', 'any')).toBeNull()
    expect(buildFtsQuery('a bc to in of', 'all')).toBeNull()
    expect(buildFtsQuery('the and how what does my', 'all')).toBeNull()
    expect(buildFtsQuery('--- ... /// ___ ???', 'all')).toBeNull()
  })

  it('safely handles hostile FTS5 syntax characters and operators', () => {
    const db = makeDb()
    const hostileInputs = [
      '"unterminated quote',
      '""double"" quotes',
      '(foo) AND (bar) OR NOT baz',
      'text:st_ino ^heading NEAR/3 blocks*',
      'NEAR AND OR',
      '***:::^^^((()))',
      'foo"bar',
      'a+b=c; [test] {braces} ~tilde',
    ]

    for (const input of hostileInputs) {
      const qAll = buildFtsQuery(input, 'all')
      const qAny = buildFtsQuery(input, 'any')
      if (qAll !== null) {
        expect(() =>
          db.prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?').all(qAll),
        ).not.toThrow()
      }
      if (qAny !== null) {
        expect(() =>
          db.prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?').all(qAny),
        ).not.toThrow()
      }
      expect(() => search(db, input)).not.toThrow()
    }

    expect(buildFtsQuery('NEAR AND OR', 'all')).toBe('"near"')
  })
})

describe('search', () => {
  it('finds C identifiers, ranks path matches above text-only matches, filters by role/sourceId, falls back all->any, and respects limit', async () => {
    const repoA = await tempDir('corvus-search-a-')
    const repoB = await tempDir('corvus-search-b-')
    await mkdir(join(repoA, 'chapters'), { recursive: true })
    await mkdir(join(repoA, 'exercises'), { recursive: true })

    await writeFile(
      join(repoA, 'exercises', 'stat_demo.c'),
      [
        '#include <sys/stat.h>',
        '',
        'ino_t read_inode(const struct stat *sb) {',
        '  return sb->st_ino;',
        '}',
        '',
      ].join('\n'),
    )

    await writeFile(
      join(repoA, 'WORKBENCH.md'),
      '# Chapter 5 Progress\nFinished buffered I/O exercises.\n',
    )

    await writeFile(
      join(repoA, 'chapters', 'ch05.md'),
      '# Chapter 5 Reference\nSee WORKBENCH for your personal exercise checklist and WORKBENCH status.\n',
    )

    await writeFile(
      join(repoA, 'chapters', 'blocks.md'),
      '# Indirect Blocks\nExt2 uses single, double, and triple indirect blocks for large files.\n',
    )

    await writeFile(
      join(repoB, 'notes.md'),
      '# External Notes\nSeparate source discussing st_ino and indirect blocks.\n',
    )

    const db = makeDb()
    db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
      'sysprog',
      'folder',
      repoA,
    )
    db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
      'notes',
      'folder',
      repoB,
    )

    const sourceA = createFolderSource('sysprog', repoA, {
      roles: [
        { glob: 'chapters/**', role: 'reference' },
        { glob: '**/WORKBENCH.md', role: 'progress' },
      ],
    })
    const sourceB = createFolderSource('notes', repoB)

    await indexSource(db, sourceA)
    await indexSource(db, sourceB)

    // Empty / stopword-only queries return []
    expect(search(db, '')).toEqual([])
    expect(search(db, 'what does the')).toEqual([])

    // Finds st_ino inside C code with valid ref, snippet, and positive score
    const inoHits = search(db, 'st_ino')
    const cHit = inoHits.find((h) => h.path === 'exercises/stat_demo.c')
    expect(cHit).toBeDefined()
    expect(cHit?.ref).toMatch(/^sysprog:exercises\/stat_demo\.c#L\d+-\d+$/)
    expect(cHit?.snippet).toContain('«st_ino»')
    expect(cHit?.score).toBeGreaterThan(0)
    expect(cHit?.role).toBe('work')

    // Path-term query ranks WORKBENCH.md above a chunk that merely mentions WORKBENCH in text
    const wbHits = search(db, 'WORKBENCH')
    expect(wbHits.length).toBeGreaterThanOrEqual(2)
    expect(wbHits[0]?.path).toBe('WORKBENCH.md')
    expect(wbHits.some((h) => h.path === 'chapters/ch05.md')).toBe(true)

    // Filter by roles
    const refOnly = search(db, 'WORKBENCH', { roles: ['reference'] })
    expect(refOnly).toHaveLength(1)
    expect(refOnly[0]?.path).toBe('chapters/ch05.md')
    expect(refOnly[0]?.role).toBe('reference')

    const progressOnly = search(db, 'WORKBENCH', { roles: ['progress'] })
    expect(progressOnly).toHaveLength(1)
    expect(progressOnly[0]?.path).toBe('WORKBENCH.md')

    // Filter by sourceIds
    const notesOnly = search(db, 'st_ino', { sourceIds: ['notes'] })
    expect(notesOnly).toHaveLength(1)
    expect(notesOnly[0]?.sourceId).toBe('notes')

    const sysprogOnly = search(db, 'st_ino', { sourceIds: ['sysprog'] })
    expect(sysprogOnly.every((h) => h.sourceId === 'sysprog')).toBe(true)
    expect(sysprogOnly.length).toBeGreaterThanOrEqual(1)

    // Empty filter arrays return []
    expect(search(db, 'st_ino', { sourceIds: [] })).toEqual([])
    expect(search(db, 'st_ino', { roles: [] })).toEqual([])

    // all -> any fallback: one matching term + one non-matching term still returns hits
    const fallbackHits = search(db, 'st_ino nonexistent_zyxwvut')
    expect(fallbackHits.length).toBeGreaterThanOrEqual(1)
    expect(fallbackHits.some((h) => h.path === 'exercises/stat_demo.c')).toBe(true)

    // Limit respected (including when all-mode returns some and any-mode fills the rest)
    const limited = search(db, 'st_ino indirect', { limit: 1 })
    expect(limited).toHaveLength(1)
    // notes.md matches BOTH st_ino and indirect (all-mode hit comes first)
    expect(limited[0]?.path).toBe('notes.md')

    const limitedTwo = search(db, 'st_ino indirect', { limit: 2 })
    expect(limitedTwo).toHaveLength(2)
    expect(limitedTwo[0]?.path).toBe('notes.md')
    // No duplicate refs/chunks
    expect(new Set(limitedTwo.map((h) => h.ref)).size).toBe(2)

    // Non-positive limits return []
    expect(search(db, 'st_ino', { limit: 0 })).toEqual([])
    expect(search(db, 'st_ino', { limit: -5 })).toEqual([])
  })

  it('caps limit at 50 even when a larger limit is requested', async () => {
    const dir = await tempDir('corvus-search-cap-')
    for (let i = 0; i < 60; i++) {
      await writeFile(join(dir, `f${String(i).padStart(2, '0')}.md`), `# File ${i}\nneedle_term\n`)
    }
    const db = makeDb()
    db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
      'many',
      'folder',
      dir,
    )
    await indexSource(db, createFolderSource('many', dir))

    expect(search(db, 'needle_term')).toHaveLength(10)
    expect(search(db, 'needle_term', { limit: 100 })).toHaveLength(50)
  })
})

describe('paths and snippets', () => {
  it('returns files with # in their names alongside other hits, and skips paths no ref can name', async () => {
    const dir = await tempDir('corvus-search-hash-')
    await writeFile(join(dir, 'notes.md'), 'the quick fox\n')
    await writeFile(join(dir, 'file #1.md'), 'hello fox\n')
    await writeFile(join(dir, 'odd#L5'), 'another fox\n')
    const db = makeDb()
    db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
      'demo',
      'folder',
      dir,
    )
    await indexSource(db, createFolderSource('demo', dir))

    const refs = search(db, 'fox').map((hit) => hit.ref)
    expect(refs.sort()).toEqual(['demo:file #1.md#L1', 'demo:notes.md#L1'])
  })

  it('strips block markers, comments and anchors from snippets', () => {
    expect(cleanSnippet('1.1 Momentum\n<!-- b:fc87a4 -->\n«Momentum» accumulates')).toBe(
      '1.1 Momentum\n«Momentum» accumulates',
    )
    expect(cleanSnippet('…c87a4 -->\n«Momentum» accumulates')).toBe('…\n«Momentum» accumulates')
    expect(cleanSnippet('«Momentum» accumulates\n\n<!-- b:fc8')).toBe('«Momentum» accumulates')
    expect(cleanSnippet('<a id="s1"></a>\n## «Pipes»')).toBe('## «Pipes»')
    expect(cleanSnippet('a --> b')).toBe('a --> b')
  })

  it('reports words too short to search', () => {
    expect(shortTerms('fd is a tool')).toEqual(['fd', 'is', 'a'])
    expect(shortTermsNotice('fd tool')).toBe(
      'Search words need at least 3 characters; ignored "fd".',
    )
    expect(shortTermsNotice('momentum')).toBeNull()
  })
})

describe('book contents lists', () => {
  it("ranks a chapter's prose above its front matter's contents list", async () => {
    const dir = await tempDir('corvus-search-contents-')
    await mkdir(join(dir, 'ch13'), { recursive: true })
    await writeFile(
      join(dir, 'ch13', '00-front.md'),
      [
        '# Chapter 13: Pipes and FIFOs',
        '',
        '## Contents',
        '',
        '- [Pipe and FIFO basics](#basics) — p. 600',
        '- [Creating a FIFO from a pipe](#fifo) — p. 610',
        '- [Pipe and FIFO limits](#limits) — p. 620',
        '',
        'This chapter is about passing data between processes.',
        '',
      ].join('\n'),
    )
    await writeFile(
      join(dir, 'ch13', '01-basics.md'),
      [
        '## Pipe and FIFO basics',
        '',
        'A pipe is a one-way channel; a FIFO is a pipe with a name in the filesystem.',
        '',
      ].join('\n'),
    )
    const db = makeDb()
    db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
      'book',
      'folder',
      dir,
    )
    await indexSource(db, createFolderSource('book', dir))

    const hits = search(db, 'pipe FIFO')
    expect(hits[0]?.path).toBe('ch13/01-basics.md')
    // The list (lines 3-8 of the front matter) isn't indexed; the opening prose after it is.
    const front = hits.filter((h) => h.path === 'ch13/00-front.md')
    expect(front.map((h) => h.startLine)).toEqual([9])
  })
})

describe('column weights', () => {
  it('ranks a heading match above an equal text match (weights must reach ORDER BY)', () => {
    const db = openMemoryDb()
    db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('s', 'folder', '/tmp/s')").run()
    const insert = db.prepare(
      `INSERT INTO chunks (source_id, path, start_line, end_line, version, role, heading, text)
       VALUES ('s', ?, 1, 1, 'v', 'work', ?, ?)`,
    )
    // Inserted first, so it wins any tie broken by id if the weights are ignored.
    insert.run('a.txt', 'plain', 'zorblax_fn here')
    insert.run('b.txt', 'zorblax_fn', 'plain here')
    expect(search(db, 'zorblax_fn').map((h) => h.path)).toEqual(['b.txt', 'a.txt'])
  })
})

describe('accents', () => {
  it('folds accents and case both ways, with composed or decomposed queries', () => {
    const db = makeDb()
    db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('s', 'folder', '/tmp/s')").run()
    const insert = db.prepare(
      `INSERT INTO chunks (source_id, path, start_line, end_line, version, role, heading, text)
       VALUES ('s', ?, 1, 1, 'v', 'work', NULL, ?)`,
    )
    insert.run('fr.md', "Le café et le résumé, c'est naïve.")
    insert.run('en.md', 'A plain cafe menu.')
    const paths = (query: string) => search(db, query).map((h) => h.path)

    expect(paths('cafe').sort()).toEqual(['en.md', 'fr.md'])
    expect(paths('CAFÉ').sort()).toEqual(['en.md', 'fr.md'])
    expect(paths('cafe\u0301').sort()).toEqual(['en.md', 'fr.md'])
    expect(paths('resume')).toEqual(['fr.md'])
    expect(paths('naive')).toEqual(['fr.md'])
    expect(search(db, 'resume')[0]?.snippet).toContain('«résumé»')
  })

  it('keeps a decomposed accent inside one query term', () => {
    expect(buildFtsQuery('re\u0301sume\u0301', 'all')).toBe('"résumé"')
    expect(shortTerms('e\u0301t')).toEqual(['ét'])
  })
})
