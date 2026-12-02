/**
 * Flags of a book from a PDF (ADR-0016): checks the extractor's run failed, each on a block of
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
): { open: number; settled: number } {
  const closed = new Map<string, { status: FlagStatus; at: string | null }>()
  for (const f of listBookFlags(db, bookId, { chapter })) {
    if (f.status !== 'open' && f.blockHash) {
      closed.set(`${f.kind}\0${f.blockHash}`, { status: f.status, at: f.resolvedAt })
    }
  }
  let open = 0
  let settled = 0
  db.exec('BEGIN')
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
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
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
