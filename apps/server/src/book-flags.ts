/**
 * Flags of a book from a PDF: checks the extractor's run failed, each on a block of
 * the reading copy (or on a page), with an image of its PDF page in the book. Rows in corvus.db,
 * so closing one doesn't rewrite the book. Re-adding a chapter replaces its flags; a flag the
 * user had closed stays closed when the same check fails on the same unchanged block.
 */
import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { MarkedBlock, SplitChapter } from './books.ts'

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

/** A flag as the extractor writes it into `flags.json`. */
export type ExtractedFlag = z.infer<typeof extractedFlagSchema>

/** Parses an extraction's `flags.json`. */
export function parseFlagsFile(text: string): ExtractedFlag[] {
  const value: unknown = JSON.parse(text)
  return z.object({ version: z.literal(1), flags: z.array(extractedFlagSchema) }).parse(value).flags
}

export type FlagStatus = 'open' | 'accepted' | 'fixed'

export type BookFlag = {
  id: string
  bookId: string
  chapter: string
  blockId: string | null
  blockHash: string | null
  kind: string
  reason: string
  pdfPage: number
  /** The page image's path inside the book. */
  image: string | null
  status: FlagStatus
  createdAt: string
  resolvedAt: string | null
}

/** Where a chapter's page images go inside the book. */
export function flagImagePath(chapterId: string, image: string): string {
  return `flags/${chapterId}/${image.slice('flags/'.length)}`
}

/**
 * The block a flag is on: the one whose lines hold the flagged block's first line, else the
 * first block after it. Page-level flags have none.
 */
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

/** A book's flags, open ones first, in page order; optionally one chapter's. */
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

/**
 * Replaces a chapter's flags with a new extraction's. A new flag stays closed when a closed one
 * had the same kind on a block with the same hash: that check was already settled.
 */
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
  /** When false, the caller already holds the transaction. Nested BEGIN is not used. */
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

/** Closes or reopens a flag. */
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

/** Closes a block's open flags as fixed: the person changed its text. */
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

/**
 * Opens a chapter's fixed flags again where a block reads as it did when flagged (a fix undone),
 * moved onto that block's id.
 */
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

export type BookOverride = {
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

/** A chapter's fixes, oldest first: the order they're replayed in. */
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

/**
 * Keeps a fix. A second fix to text an earlier one wrote folds into it, so replaying goes from
 * the extracted text to the latest in one step.
 */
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

/** An agent pass's edit of one page, as a job records it. */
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

export type BookEdit = BookEditInput & { id: string }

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

/** A book's agent edits, by chapter and page; optionally one chapter's. */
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

/**
 * Keeps an agent pass's edits. A later accepted edit of a page replaces the earlier one for the
 * same extracted text, so replaying uses the latest; the same edit twice is kept once.
 */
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

/** The latest accepted agent edit of a page, as the fix view shows it. */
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
