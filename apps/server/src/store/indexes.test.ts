import type { DatabaseSync } from 'node:sqlite'
import type { NotebookDto } from '@corvus/shared/notebooks'
import { describe, expect, it } from 'vitest'
import { addMessage, createThread } from '../chat/threads.ts'
import { insertExplorer } from '../explorers.ts'
import { createTestApp } from '../http/app.fixtures.ts'
import { openMemoryDb } from './db.ts'

function names(db: DatabaseSync, sql: string): string[] {
  return db
    .prepare(sql)
    .all()
    .map((row) => String(row.name))
}

function indexColumns(db: DatabaseSync, table: string): string[][] {
  return names(db, `SELECT name FROM pragma_index_list('${table}')`).map((index) =>
    names(db, `SELECT name FROM pragma_index_info('${index}') ORDER BY seqno`),
  )
}

function unindexedForeignKeys(db: DatabaseSync): string[] {
  const missing: string[] = []
  const tables = names(
    db,
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  )
  for (const table of tables) {
    const keys = new Map<number, { parent: string; columns: string[] }>()
    for (const row of db.prepare(`SELECT * FROM pragma_foreign_key_list('${table}')`).all()) {
      const key = keys.get(Number(row.id)) ?? { parent: String(row.table), columns: [] }
      key.columns.push(String(row.from))
      keys.set(Number(row.id), key)
    }
    const indexes = indexColumns(db, table)
    for (const { parent, columns } of keys.values()) {
      const covered = indexes.some((index) => {
        const leading = index.slice(0, columns.length)
        return leading.length === columns.length && columns.every((c) => leading.includes(c))
      })
      if (!covered) missing.push(`${table}(${columns.join(', ')}) -> ${parent}`)
    }
  }
  return missing
}

// Tables that grow with use; a full scan of any of them gets slower every week of study.
const GROWING = [
  'messages',
  'threads',
  'chunks',
  'artifacts',
  'attempts',
  'explorers',
  'asides',
  'annotations',
  'study_log',
  'source_edits',
  'flashcard_schedule',
  'flashcard_reviews',
  'section_recalls',
  'podcasts',
]

// The query plan names a table by its alias when the query gives it one.
function tableAliases(sql: string): Map<string, string> {
  const aliases = new Map<string, string>()
  const reserved = /^(on|where|join|left|inner|cross|group|order|limit|using|natural|union)$/i
  for (const match of sql.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)) {
    const [, table, alias] = match
    if (table && alias && !reserved.test(alias)) aliases.set(alias, table)
  }
  return aliases
}

function fullScans(db: DatabaseSync, sql: string): string[] {
  const aliases = tableAliases(sql)
  const scans: string[] = []
  for (const row of db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()) {
    const detail = String(row.detail)
    const name = /^SCAN (\w+)/.exec(detail)?.[1]
    const table = name ? (aliases.get(name) ?? name) : undefined
    if (table && GROWING.includes(table)) scans.push(detail)
  }
  return scans
}

function recordStatements(db: DatabaseSync): Set<string> {
  const seen = new Set<string>()
  const prepare = db.prepare.bind(db)
  db.prepare = (sql: string) => {
    seen.add(sql)
    return prepare(sql)
  }
  return seen
}

describe('indexes', () => {
  it('index every foreign key, so lookups and cascades read the index instead of the table', () => {
    const db = openMemoryDb()
    expect(unindexedForeignKeys(db), 'add an index whose leading columns are these').toEqual([])
    db.close()
  })

  it('keep the chat, notebook and explorer routes off full scans of growing tables', async () => {
    const { db, app } = createTestApp()
    const thread = createThread(db, { notebookId: 'default' })
    addMessage(db, thread.id, { role: 'user', content: 'hello' })
    const first = insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'Orbit',
      caption: 'An orbit',
      html: '<p>orbit</p>',
      model: null,
    })
    insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'Orbit',
      caption: 'A better orbit',
      html: '<p>orbit 2</p>',
      model: null,
      replaces: first,
    })

    const statements = recordStatements(db)
    for (const path of [
      '/api/notebooks',
      '/api/notebooks/default/threads',
      `/api/threads/${thread.id}`,
      '/api/notebooks/default/explorers',
      `/api/explorers/${first}`,
      '/api/notebooks/default/study-log',
      '/api/notebooks/default/flashcards/due',
      '/api/notebooks/default/artifacts',
      '/api/notebooks/default/sources',
      '/api/notebooks/default/annotations',
      '/api/notebooks/default/podcasts',
    ]) {
      const res = await app.request(path)
      expect(res.status, path).toBe(200)
    }
    const deleted = await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })
    expect(deleted.ok).toBe(true)
    const other = await app.request('/api/notebooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Other' }),
    })
    const { id } = (await other.json()) as NotebookDto
    expect((await app.request(`/api/notebooks/${id}`, { method: 'DELETE' })).ok).toBe(true)

    expect(statements.size).toBeGreaterThan(10)
    const scans = [...statements].flatMap((sql) =>
      fullScans(db, sql).map((scan) => `${scan}\n  in: ${sql.replace(/\s+/g, ' ').trim()}`),
    )
    expect(scans).toEqual([])
    db.close()
  })
})
