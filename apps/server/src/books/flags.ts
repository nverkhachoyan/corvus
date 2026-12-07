import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { MarkedBlock, SplitChapter } from './split.ts'

const extractedFlagSchema = z.object({
  id: z.string(),
  chapter: z.string(),
  page: z.number().int(),
  pdf_page: z.number().int().positive(),
  kind: z.string().min(1),
  reason: z.string().min(1),
  block: z.string(),
  line: z.number().int().nonnegative().nullable(),
  image: z.string().regex(/^flags\/page-\d{3,}\.png$/),
})

export type ExtractedFlag = z.infer<typeof extractedFlagSchema>

export function parseFlagsFile(text: string): ExtractedFlag[] {
  const value: unknown = JSON.parse(text)
  return z.object({ version: z.literal(1), flags: z.array(extractedFlagSchema) }).parse(value).flags
}

type FlagStatus = 'open' | 'accepted' | 'fixed'

type BookFlag = {
  id: string
  bookId: string
  chapter: string
  blockId: string | null
  blockHash: string | null
  kind: string
  reason: string
  pdfPage: number
  image: string | null
  status: FlagStatus
  createdAt: string
  resolvedAt: string | null
}

export function flagImagePath(chapterId: string, image: string): string {
  return `flags/${chapterId}/${image.slice('flags/'.length)}`
}

export function blockOfFlag(split: SplitChapter, flag: ExtractedFlag): MarkedBlock | null {
  const line = flag.line
  if (line === null) return null
  const blocks = [split.front, ...split.sections].flatMap((p) => p.blocks)
  return (
    blocks.find((b) => b.start <= line && line < b.end) ??
    blocks.find((b) => b.start >= line) ??
    null
  )
}

const rowSchema = z.object({
  id: z.string(),
  book_id: z.string(),
  chapter: z.string(),
  block_id: z.string().nullable(),
  block_hash: z.string().nullable(),
  kind: z.string(),
  reason: z.string(),
  pdf_page: z.number(),
  image: z.string().nullable(),
  status: z.enum(['open', 'accepted', 'fixed']),
  created_at: z.string(),
  resolved_at: z.string().nullable(),
})

function toFlag(row: z.infer<typeof rowSchema>): BookFlag {
  return {
    id: row.id,
    bookId: row.book_id,
    chapter: row.chapter,
    blockId: row.block_id,
    blockHash: row.block_hash,
    kind: row.kind,
    reason: row.reason,
    pdfPage: row.pdf_page,
    image: row.image,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  }
}

export function listBookFlags(
  db: DatabaseSync,
  bookId: string,
  opts: { chapter?: string } = {},
): BookFlag[] {
  const rows = db
    .prepare(
      `SELECT * FROM book_flags WHERE book_id = ? AND (? IS NULL OR chapter = ?)
       ORDER BY status != 'open', chapter, pdf_page, rowid`,
    )
    .all(bookId, opts.chapter ?? null, opts.chapter ?? null)
  return rows.map((r) => toFlag(rowSchema.parse(r)))
}

// Preserves closed status across re-extraction when kind and block hash are unchanged.
export function replaceChapterFlags(
  db: DatabaseSync,
  bookId: string,
  chapter: string,
  flags: readonly {
    block: MarkedBlock | null
    kind: string
    reason: string
    pdfPage: number
    image: string | null
  }[],
  now: string = new Date().toISOString(),
  // False when the caller already holds a SQLite transaction (node:sqlite forbids nested BEGIN).
  ownTransaction = true,
): { open: number; settled: number } {
  const closed = new Map<string, { status: FlagStatus; at: string | null }>()
  for (const f of listBookFlags(db, bookId, { chapter })) {
    if (f.status !== 'open' && f.blockHash) {
      closed.set(`${f.kind}\0${f.blockHash}`, { status: f.status, at: f.resolvedAt })
    }
  }
  let open = 0
  let settled = 0
  if (ownTransaction) db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM book_flags WHERE book_id = ? AND chapter = ?').run(bookId, chapter)
    const insert = db.prepare(
      `INSERT INTO book_flags (id, book_id, chapter, block_id, block_hash, kind, reason, pdf_page,
         image, status, created_at, resolved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const f of flags) {
      const was = f.block ? closed.get(`${f.kind}\0${f.block.hash}`) : undefined
      if (was) settled++
      else open++
      insert.run(
        `f${randomBytes(6).toString('hex')}`,
        bookId,
        chapter,
        f.block?.id ?? null,
        f.block?.hash ?? null,
        f.kind,
        f.reason,
        f.pdfPage,
        f.image,
        was?.status ?? 'open',
        now,
        was?.at ?? null,
      )
    }
    if (ownTransaction) db.exec('COMMIT')
  } catch (err) {
    if (ownTransaction) db.exec('ROLLBACK')
    throw err
  }
  return { open, settled }
}

export function setFlagStatus(
  db: DatabaseSync,
  bookId: string,
  flagId: string,
  status: FlagStatus,
  now: string = new Date().toISOString(),
): BookFlag {
  const result = db
    .prepare('UPDATE book_flags SET status = ?, resolved_at = ? WHERE id = ? AND book_id = ?')
    .run(status, status === 'open' ? null : now, flagId, bookId)
  if (result.changes === 0) throw new Error(`No flag ${flagId} in ${bookId}`)
  const row = db.prepare('SELECT * FROM book_flags WHERE id = ?').get(flagId)
  return toFlag(rowSchema.parse(row))
}

export function setBlockFlagsFixed(
  db: DatabaseSync,
  bookId: string,
  blockId: string,
  now: string = new Date().toISOString(),
): void {
  db.prepare(
    `UPDATE book_flags SET status = 'fixed', resolved_at = ?
     WHERE book_id = ? AND block_id = ? AND status = 'open'`,
  ).run(now, bookId, blockId)
}

export function reopenFixedFlags(
  db: DatabaseSync,
  bookId: string,
  chapter: string,
  blocks: readonly { id: string; hash: string }[],
): number {
  const byHash = new Map(blocks.map((b) => [b.hash, b.id]))
  const reopen = db.prepare(
    `UPDATE book_flags SET status = 'open', resolved_at = NULL, block_id = ? WHERE id = ?`,
  )
  let n = 0
  for (const f of listBookFlags(db, bookId, { chapter })) {
    const id = f.status === 'fixed' && f.blockHash ? byHash.get(f.blockHash) : undefined
    if (id) {
      reopen.run(id, f.id)
      n++
    }
  }
  return n
}

type BookOverride = {
  id: string
  bookId: string
  chapter: string
  blockId: string
  pdfPage: number | null
  oldText: string
  newText: string
  createdAt: string
}

const overrideRow = z.object({
  id: z.string(),
  book_id: z.string(),
  chapter: z.string(),
  block_id: z.string(),
  pdf_page: z.number().nullable(),
  old_text: z.string(),
  new_text: z.string(),
  created_at: z.string(),
})

export function listOverrides(db: DatabaseSync, bookId: string, chapter?: string): BookOverride[] {
  return db
    .prepare(
      `SELECT * FROM book_overrides WHERE book_id = ? AND (? IS NULL OR chapter = ?)
       ORDER BY created_at, rowid`,
    )
    .all(bookId, chapter ?? null, chapter ?? null)
    .map((r) => {
      const row = overrideRow.parse(r)
      return {
        id: row.id,
        bookId: row.book_id,
        chapter: row.chapter,
        blockId: row.block_id,
        pdfPage: row.pdf_page,
        oldText: row.old_text,
        newText: row.new_text,
        createdAt: row.created_at,
      }
    })
}

// Folds chained fixes into the earlier override so replay jumps from extracted text to latest.
export function saveOverride(
  db: DatabaseSync,
  o: Omit<BookOverride, 'id' | 'createdAt'>,
  now: string = new Date().toISOString(),
): void {
  const earlier = listOverrides(db, o.bookId, o.chapter).find((x) => x.newText === o.oldText)
  if (earlier) {
    if (earlier.oldText === o.newText) {
      db.prepare('DELETE FROM book_overrides WHERE id = ?').run(earlier.id)
    } else {
      db.prepare('UPDATE book_overrides SET new_text = ?, block_id = ? WHERE id = ?').run(
        o.newText,
        o.blockId,
        earlier.id,
      )
    }
    return
  }
  db.prepare(
    `INSERT INTO book_overrides (id, book_id, chapter, block_id, pdf_page, old_text, new_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `o${randomBytes(6).toString('hex')}`,
    o.bookId,
    o.chapter,
    o.blockId,
    o.pdfPage,
    o.oldText,
    o.newText,
    now,
  )
}

export type BookEditInput = {
  chapter: string
  pdfPage: number
  provider: string
  model: string | null
  status: 'accepted' | 'refused'
  reason: string | null
  oldText: string
  newText: string
  at: string
}

type BookEdit = BookEditInput & { id: string }

const editRow = z.object({
  id: z.string(),
  chapter: z.string(),
  pdf_page: z.number(),
  provider: z.string(),
  model: z.string().nullable(),
  status: z.enum(['accepted', 'refused']),
  reason: z.string().nullable(),
  old_text: z.string(),
  new_text: z.string(),
  created_at: z.string(),
})

export function listEdits(db: DatabaseSync, bookId: string, chapter?: string): BookEdit[] {
  return db
    .prepare(
      `SELECT * FROM book_edits WHERE book_id = ? AND (? IS NULL OR chapter = ?)
       ORDER BY chapter, pdf_page, created_at, rowid`,
    )
    .all(bookId, chapter ?? null, chapter ?? null)
    .map((r) => {
      const row = editRow.parse(r)
      return {
        id: row.id,
        chapter: row.chapter,
        pdfPage: row.pdf_page,
        provider: row.provider,
        model: row.model,
        status: row.status,
        reason: row.reason,
        oldText: row.old_text,
        newText: row.new_text,
        at: row.created_at,
      }
    })
}

// Replaces older accepted edits for the same page text so replay applies the latest version.
export function saveEdits(db: DatabaseSync, bookId: string, edits: readonly BookEditInput[]): void {
  if (edits.length === 0) return
  const existing = listEdits(db, bookId)
  const insert = db.prepare(
    `INSERT INTO book_edits (id, book_id, chapter, pdf_page, provider, model, status, reason,
       old_text, new_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const drop = db.prepare('DELETE FROM book_edits WHERE id = ?')
  for (const e of edits) {
    const same = existing.find(
      (x) =>
        x.chapter === e.chapter &&
        x.pdfPage === e.pdfPage &&
        x.oldText === e.oldText &&
        x.newText === e.newText &&
        x.status === e.status,
    )
    if (same) continue
    if (e.status === 'accepted') {
      for (const x of existing) {
        if (
          x.status === 'accepted' &&
          x.chapter === e.chapter &&
          x.pdfPage === e.pdfPage &&
          x.oldText === e.oldText
        ) {
          drop.run(x.id)
        }
      }
    }
    insert.run(
      `e${randomBytes(6).toString('hex')}`,
      bookId,
      e.chapter,
      e.pdfPage,
      e.provider,
      e.model,
      e.status,
      e.reason,
      e.oldText,
      e.newText,
      e.at,
    )
  }
}

export function agentEditOf(
  edits: readonly BookEdit[],
  chapter: string,
  pdfPage: number,
): { model: string | null; oldText: string; newText: string } | null {
  const edit = edits
    .filter((e) => e.status === 'accepted' && e.chapter === chapter && e.pdfPage === pdfPage)
    .at(-1)
  return edit ? { model: edit.model, oldText: edit.oldText, newText: edit.newText } : null
}
