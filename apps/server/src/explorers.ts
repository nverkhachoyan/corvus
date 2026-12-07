import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ProvenanceDto } from '@corvus/shared/artifacts'
import type {
  ExplorerDto,
  ExplorerPinDto,
  ExplorerReport,
  ExplorerSummaryDto,
} from '@corvus/shared/explorers'
import { isKitSpecifier, KIT_VERSION } from '@corvus/shared/kit'
import { parseRef } from './sources/index.ts'

// Built explorers: HTML the agent writes with render_explorer, stored in Corvus's
// own database. The MCP process inserts a row and waits; `corvus serve` writes the browser's
// render report onto it. SQLite (WAL) is the channel between the two processes.

/** Largest explorer HTML render_explorer accepts. */
export const MAX_EXPLORER_HTML = 64 * 1024
/** Largest saved state (JSON) an explorer may keep. */
export const MAX_EXPLORER_STATE = 16 * 1024
export const MAX_REPORT_ERRORS = 20
export const MAX_REPORT_MESSAGE = 500

export function htmlSha256(html: string): string {
  return createHash('sha256').update(html, 'utf8').digest('hex')
}

export type NewExplorer = {
  notebookId: string
  threadId: string | null
  title: string
  caption: string
  html: string
  model: string | null
  /** Checked, normalized refs the explorer models, and the cited files' versions. */
  cites?: readonly string[]
  provenance?: readonly ProvenanceDto[]
  /** An earlier explorer this one fixes or revises. */
  replaces?: string | null
}

export function insertExplorer(db: DatabaseSync, input: NewExplorer): string {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO explorers (id, notebook_id, thread_id, html_sha256, title, caption, html, model,
       cites_json, provenance_json, kit_version, replaces, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.notebookId,
    input.threadId,
    htmlSha256(input.html),
    input.title,
    input.caption,
    input.html,
    input.model,
    JSON.stringify(input.cites ?? []),
    JSON.stringify(input.provenance ?? []),
    KIT_VERSION,
    input.replaces ?? null,
    new Date().toISOString(),
  )
  return id
}

/** The thread an explorer belongs to, or undefined when there is no such explorer. */
export function explorerThread(db: DatabaseSync, id: string): string | null | undefined {
  const row = db.prepare('SELECT thread_id FROM explorers WHERE id = ?').get(id)
  if (!row) return undefined
  return typeof row.thread_id === 'string' ? row.thread_id : null
}

/** Explorers of a thread created since `since` whose render report found a problem. */
export function failedAttemptsSince(db: DatabaseSync, threadId: string, since: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM explorers WHERE thread_id = ? AND created_at >= ?
         AND json_extract(report_json, '$.status') IN ('errors', 'empty')`,
    )
    .get(threadId, since)
  return row && typeof row.n === 'number' ? row.n : 0
}

const SCRIPT_SRC_RE = /<script\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi
const STYLESHEET_RE = /<link\b[^>]*\bhref\s*=\s*["']?([^"'\s>]+)/gi
const REMOTE_ATTR_RE =
  /\b(?:src|href|xlink:href|action|poster)\s*=\s*["']?\s*((?:https?:)?\/\/[^"'\s>]+)/gi
const CSS_URL_RE = /url\(\s*["']?\s*((?:https?:)?\/\/[^"')\s]+)/gi
const STATIC_IMPORT_RE = /\bimport\s+(?:[\w$*{}\s,]+?\s+from\s+)?["']([^"']+)["']/g
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g
/** A length in vh-like units (vh, dvh, vmin…: not vw), in a stylesheet, an attribute or a script. */
const VIEWPORT_UNIT_RE = /(?<![\w.])(\d*\.?\d+[dsl]?v(?:h|min|max|b))\b/gi

function matches(re: RegExp, text: string): string[] {
  return [...text.matchAll(re)].flatMap((m) => (m[1] ? [m[1]] : []))
}

/**
 * Problems a browser would hit anyway, caught before anything renders: libraries loaded by
 * URL, imports from outside the kit, anything fetched from the network, and viewport units,
 * which size against a frame that sizes itself to the content. The most common one is a CDN
 * script.
 */
export function checkExplorerHtml(html: string): string[] {
  const problems = new Set<string>()
  const reported = new Set<string>()
  for (const src of matches(SCRIPT_SRC_RE, html)) {
    reported.add(src)
    problems.add(
      `<script src="${src}"> can't load: there is no network. Import a kit library in a ` +
        '<script type="module"> instead, or write the code inline.',
    )
  }
  for (const href of matches(STYLESHEET_RE, html)) {
    reported.add(href)
    problems.add(`<link href="${href}"> can't load: the kit's stylesheets are already included.`)
  }
  for (const url of [...matches(REMOTE_ATTR_RE, html), ...matches(CSS_URL_RE, html)]) {
    if (reported.has(url)) continue
    problems.add(`${url} can't load: an explorer has no network. Draw it or embed it as data.`)
  }
  for (const specifier of [
    ...matches(STATIC_IMPORT_RE, html),
    ...matches(DYNAMIC_IMPORT_RE, html),
  ]) {
    if (!isKitSpecifier(specifier)) {
      problems.add(`import "${specifier}" isn't in the kit. Only the kit's libraries load.`)
    }
  }
  const units = [...new Set(matches(VIEWPORT_UNIT_RE, html))]
  if (units.length > 0) {
    problems.add(
      `${units.slice(0, 3).join(', ')}: vh-style units don't work in an explorer. Its frame is ` +
        'as tall as its content, so a height in vh grows without end. Use px, or let the ' +
        'content set the height.',
    )
  }
  return [...problems]
}

function parseJson(text: unknown): unknown {
  if (typeof text !== 'string') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A stored report, or null when it is missing or not in the expected shape. */
export function parseReport(value: unknown): ExplorerReport | null {
  if (!isRecord(value)) return null
  const { status, errors, at } = value
  if (status !== 'ok' && status !== 'errors' && status !== 'empty') return null
  if (typeof at !== 'string' || !Array.isArray(errors)) return null
  const parsed: ExplorerReport['errors'] = []
  for (const e of errors) {
    if (!isRecord(e) || typeof e.kind !== 'string' || typeof e.message !== 'string') continue
    parsed.push({
      kind: e.kind,
      message: e.message,
      ...(typeof e.line === 'number' ? { line: e.line } : {}),
      ...(typeof e.col === 'number' ? { col: e.col } : {}),
    })
  }
  return { status, errors: parsed, at }
}

export function getExplorer(db: DatabaseSync, id: string): ExplorerDto | null {
  const row = db
    .prepare(
      `SELECT id, thread_id, title, caption, html, cites_json, kit_version, replaces, state_json,
         report_json, created_at FROM explorers WHERE id = ?`,
    )
    .get(id)
  if (!row) return null
  return {
    id: String(row.id),
    threadId: typeof row.thread_id === 'string' ? row.thread_id : null,
    title: String(row.title),
    caption: String(row.caption),
    html: String(row.html),
    cites: stringArray(parseJson(row.cites_json)),
    kitVersion: String(row.kit_version),
    replaces: typeof row.replaces === 'string' ? row.replaces : null,
    state: parseJson(row.state_json),
    report: parseReport(parseJson(row.report_json)),
    createdAt: String(row.created_at),
  }
}

/** Where an aside's own block was, from the first of its stored cites. */
function pinnedFile(citesJson: unknown): string {
  const cites = parseJson(citesJson)
  const first: unknown = Array.isArray(cites) ? cites[0] : null
  return isRecord(first) && typeof first.ref === 'string' ? parseRef(first.ref).path : ''
}

/**
 * A notebook's saved explorers for the Library, newest first, with the asides that mount them.
 * One whose render found a problem, or that a later explorer replaces, is left out unless an
 * aside mounts it.
 */
export function listExplorers(db: DatabaseSync, notebookId: string): ExplorerSummaryDto[] {
  const pins = new Map<string, ExplorerPinDto[]>()
  const pinRows = db
    .prepare(
      `SELECT id, explorer_id, book_id, block_id, cites_json FROM asides
       WHERE notebook_id = ? AND explorer_id IS NOT NULL ORDER BY created_at, rowid`,
    )
    .all(notebookId)
  for (const row of pinRows) {
    const explorerId = String(row.explorer_id)
    const list = pins.get(explorerId) ?? []
    list.push({
      asideId: String(row.id),
      bookId: String(row.book_id),
      block: String(row.block_id),
      file: pinnedFile(row.cites_json),
    })
    pins.set(explorerId, list)
  }
  const rows = db
    .prepare(
      `SELECT e.id, e.thread_id, e.title, e.caption, e.cites_json, e.created_at FROM explorers e
       WHERE e.notebook_id = ?
         AND ((COALESCE(json_extract(e.report_json, '$.status'), 'ok') = 'ok'
           AND NOT EXISTS (SELECT 1 FROM explorers r WHERE r.replaces = e.id))
           OR EXISTS (SELECT 1 FROM asides a WHERE a.explorer_id = e.id))
       ORDER BY e.created_at DESC, e.rowid DESC`,
    )
    .all(notebookId)
  return rows.map((row) => ({
    id: String(row.id),
    threadId: typeof row.thread_id === 'string' ? row.thread_id : null,
    title: String(row.title),
    caption: String(row.caption),
    cites: stringArray(parseJson(row.cites_json)),
    createdAt: String(row.created_at),
    pins: pins.get(String(row.id)) ?? [],
  }))
}

/** The notebook an explorer belongs to, or null when there is no such explorer. */
export function explorerNotebook(db: DatabaseSync, id: string): string | null {
  const row = db.prepare('SELECT notebook_id FROM explorers WHERE id = ?').get(id)
  return row && typeof row.notebook_id === 'string' ? row.notebook_id : null
}

/** Deletes an explorer; asides that mounted it keep their note. False when there is none. */
export function deleteExplorer(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM explorers WHERE id = ?').run(id).changes > 0
}

/** Saves an explorer's state; false when there is no such explorer. */
export function saveExplorerState(db: DatabaseSync, id: string, state: unknown): boolean {
  const json = JSON.stringify(state ?? null)
  if (Buffer.byteLength(json, 'utf8') > MAX_EXPLORER_STATE) {
    throw new Error(`State is larger than ${MAX_EXPLORER_STATE / 1024} KB`)
  }
  return db.prepare('UPDATE explorers SET state_json = ? WHERE id = ?').run(json, id).changes > 0
}

/** Trims a browser report to the stored limits. */
export function boundReport(report: Omit<ExplorerReport, 'at'>): ExplorerReport {
  return {
    status: report.status,
    errors: report.errors.slice(0, MAX_REPORT_ERRORS).map((e) => ({
      ...e,
      kind: e.kind.slice(0, 40),
      message: e.message.slice(0, MAX_REPORT_MESSAGE),
    })),
    at: new Date().toISOString(),
  }
}

/**
 * Writes a render report onto the newest unreported explorer of a thread with that HTML.
 * Returns false when no such row exists (yet).
 */
export function recordReport(
  db: DatabaseSync,
  threadId: string,
  sha256: string,
  report: ExplorerReport,
): boolean {
  const row = db
    .prepare(
      `SELECT id FROM explorers WHERE thread_id = ? AND html_sha256 = ? AND report_json IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(threadId, sha256)
  if (!row) return false
  db.prepare('UPDATE explorers SET report_json = ? WHERE id = ?').run(
    JSON.stringify(report),
    String(row.id),
  )
  return true
}

export function readReport(db: DatabaseSync, id: string): ExplorerReport | null {
  const row = db.prepare('SELECT report_json FROM explorers WHERE id = ?').get(id)
  return row ? parseReport(parseJson(row.report_json)) : null
}

/** Polls for an explorer's render report until it arrives or `timeoutMs` passes. */
export async function waitForReport(
  db: DatabaseSync,
  id: string,
  opts: { timeoutMs: number; intervalMs: number; signal?: AbortSignal },
): Promise<ExplorerReport | null> {
  const deadline = Date.now() + opts.timeoutMs
  for (;;) {
    const report = readReport(db, id)
    if (report) return report
    if (Date.now() >= deadline || opts.signal?.aborted) return null
    await new Promise((resolve) => setTimeout(resolve, opts.intervalMs))
  }
}
