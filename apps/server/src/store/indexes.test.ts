import type { DatabaseSync } from 'node:sqlite'
import { API_ROUTES, matchApiRoute } from '@corvus/shared/api-routes'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildDigest } from '../agent/digest.ts'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { openMemoryDb } from './db.ts'
import {
  deletePaths,
  routePaths,
  studiedNotebook,
  toolArgs,
  writePaths,
  writeToolArgs,
} from './studied-notebook.fixtures.ts'

type RouteRequest = { path: string; json?: unknown; status?: number }

function init(method: string, request: RouteRequest): RequestInit {
  if (!('json' in request)) return { method }
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request.json),
  }
}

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
  'section_warmups',
  'book_terms',
  'section_opens',
  'reading_progress',
  'podcasts',
  'provenance',
  'agent_file_reads',
  'quiz_missed_cards',
  'book_card_decks',
  'book_flags',
  'book_edits',
  'book_overrides',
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

function recordStatements(db: DatabaseSync): () => string[] {
  const seen = new Set<string>()
  const prepare = db.prepare.bind(db)
  db.prepare = (sql: string) => {
    seen.add(sql)
    return prepare(sql)
  }
  return () => {
    db.prepare = prepare
    return [...seen]
  }
}

function scanReport(db: DatabaseSync, statements: readonly string[]): string[] {
  return statements.flatMap((sql) =>
    fullScans(db, sql).map((scan) => `${scan}\n  in: ${sql.replace(/\s+/g, ' ').trim()}`),
  )
}

describe('indexes', () => {
  it('index every foreign key, so lookups and cascades read the index instead of the table', () => {
    const db = openMemoryDb()
    expect(unindexedForeignKeys(db), 'add an index whose leading columns are these').toEqual([])
    db.close()
  })

  it('keep filling a notebook and every route off full scans of growing tables', async () => {
    const db = openMemoryDb()
    const stopRecording = recordStatements(db)
    const { app, ids } = await studiedNotebook(db)

    const requests: [string, Record<string, RouteRequest>][] = [
      ['GET', routePaths(ids)],
      ['WRITE', writePaths(ids)],
      ['DELETE', deletePaths(ids)],
    ]
    for (const [kind, paths] of requests) {
      const wanted: Record<string, string> = {}
      const got: Record<string, string> = {}
      for (const [route, request] of Object.entries(paths)) {
        const method = route.slice(0, route.indexOf(' '))
        const { path, status = 200 } = request
        const reached = matchApiRoute(method, new URL(path, 'http://corvus').pathname)
        wanted[route] = `${route} ${status}`
        const response = await app.request(path, init(method, request))
        const body = await response.text()
        got[route] = `${reached} ${response.status}`
        if (response.status !== status) got[route] += ` ${body}`
      }
      expect(got).toEqual(wanted)
      const methods = kind === 'WRITE' ? ['POST', 'PUT', 'PATCH'] : [kind]
      const unrun = API_ROUTES.filter(
        (r) => methods.some((m) => r.startsWith(`${m} `)) && !(r in paths),
      )
      expect(unrun, 'add these to the studied notebook so their queries are checked').toEqual([])
    }

    const statements = stopRecording()
    expect(statements.length).toBeGreaterThan(80)
    expect(scanReport(db, statements)).toEqual([])
    db.close()
  })

  it('keep the agent digest and every agent tool off full scans of growing tables', async () => {
    const { db, ids } = await studiedNotebook()
    const ctx = createToolContext(db, 'default', { threadId: ids.thread, model: null })
    const readArgs = toolArgs(ids)
    const writeArgs = writeToolArgs(ids)

    const stopRecording = recordStatements(db)
    await buildDigest(db, 'default', ctx.loadSource)
    const outcomes: Record<string, string> = {}
    const runs = [
      ...corvusTools.filter((t) => t.readOnly !== false).map((t) => [t, readArgs[t.name]] as const),
      ...Object.entries(writeArgs).map(
        ([name, input]) => [corvusTools.find((t) => t.name === name), input] as const,
      ),
    ]
    for (const [tool, input] of runs) {
      if (!tool || !input) continue
      const key = tool.readOnly === false ? `${tool.name} (write)` : tool.name
      try {
        await tool.run(ctx, z.object(tool.input).parse(input))
        outcomes[key] = 'ok'
      } catch (err) {
        outcomes[key] = err instanceof Error ? err.message : String(err)
      }
    }
    const statements = stopRecording()

    const wanted = Object.fromEntries([
      ...corvusTools.filter((t) => t.readOnly !== false).map((t) => [t.name, 'ok']),
      ...corvusTools.filter((t) => t.readOnly === false).map((t) => [`${t.name} (write)`, 'ok']),
    ])
    expect(outcomes, 'add missing tools to toolArgs or writeToolArgs').toEqual(wanted)
    expect(statements.length).toBeGreaterThan(15)
    expect(scanReport(db, statements)).toEqual([])
    db.close()
  })
})
