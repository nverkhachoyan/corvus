import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ExplorerDto, ExplorerReport } from '@corvus/shared'

// Built explorers (ADR-0015): HTML the agent writes with render_explorer, stored in Corvus's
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
}

export function insertExplorer(db: DatabaseSync, input: NewExplorer): string {
  const id = randomUUID()
  db.prepare(
    `INSERT INTO explorers (id, notebook_id, thread_id, html_sha256, title, caption, html, model,
       created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.notebookId,
    input.threadId,
    htmlSha256(input.html),
    input.title,
    input.caption,
    input.html,
    input.model,
    new Date().toISOString(),
  )
  return id
}

function parseJson(text: unknown): unknown {
  if (typeof text !== 'string') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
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
      `SELECT id, thread_id, title, caption, html, state_json, report_json, created_at
       FROM explorers WHERE id = ?`,
    )
    .get(id)
  if (!row) return null
  return {
    id: String(row.id),
    threadId: typeof row.thread_id === 'string' ? row.thread_id : null,
    title: String(row.title),
    caption: String(row.caption),
    html: String(row.html),
    state: parseJson(row.state_json),
    report: parseReport(parseJson(row.report_json)),
    createdAt: String(row.created_at),
  }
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
