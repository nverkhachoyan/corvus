import type { DatabaseSync } from 'node:sqlite'
import { bookProgress } from './annotations.ts'

export type ChapterPart = {
  file: string
  slug: string
  title: string
  ids: readonly string[]
}

export type CarriedState = { moved: number; dropped: string[] }

// Where each old section file's text went: the new file holding most of its block ids, else
// the new section with its slug, else null (the section is gone).
export function sectionMoves(
  before: readonly ChapterPart[],
  after: readonly ChapterPart[],
): Map<string, string | null> {
  const fileOfBlock = new Map<string, string>()
  for (const part of after) for (const id of part.ids) fileOfBlock.set(id, part.file)
  const moves = new Map<string, string | null>()
  for (const part of before) {
    const counts = new Map<string, number>()
    for (const id of part.ids) {
      const file = fileOfBlock.get(id)
      if (file) counts.set(file, (counts.get(file) ?? 0) + 1)
    }
    let best: string | null = null
    let most = 0
    for (const [file, n] of counts) {
      if (n > most) {
        best = file
        most = n
      }
    }
    moves.set(part.file, best ?? after.find((p) => p.slug === part.slug)?.file ?? null)
  }
  return moves
}

type Tracker = { moved: Set<string>; dropped: Set<string> }

function follow(moves: ReadonlyMap<string, string | null>, file: string, seen: Tracker) {
  if (!moves.has(file)) return file
  const to = moves.get(file) ?? null
  if (to === null) seen.dropped.add(file)
  else if (to !== file) seen.moved.add(file)
  return to
}

// Rows keyed by an old file that no section holds any more are left as they were.
function moveRows(
  db: DatabaseSync,
  table: 'section_recalls' | 'section_warmups',
  bookId: string,
  moves: ReadonlyMap<string, string | null>,
  seen: Tracker,
) {
  const update = db.prepare(`UPDATE ${table} SET file = ? WHERE id = ?`)
  for (const row of db.prepare(`SELECT id, file FROM ${table} WHERE book_id = ?`).all(bookId)) {
    const id = String(row.id)
    const file = String(row.file)
    const to = follow(moves, file, seen)
    if (to !== null && to !== file) update.run(to, id)
  }
}

function moveOpens(
  db: DatabaseSync,
  bookId: string,
  moves: ReadonlyMap<string, string | null>,
  seen: Tracker,
) {
  const rows = db
    .prepare('SELECT file, notebook_id, opened_at FROM section_opens WHERE book_id = ?')
    .all(bookId)
  const moving: { to: string; notebookId: string; openedAt: string }[] = []
  const remove = db.prepare('DELETE FROM section_opens WHERE book_id = ? AND file = ?')
  for (const row of rows) {
    const file = String(row.file)
    const to = follow(moves, file, seen)
    if (to === null || to === file) continue
    remove.run(bookId, file)
    moving.push({ to, notebookId: String(row.notebook_id), openedAt: String(row.opened_at) })
  }
  const insert = db.prepare(
    `INSERT INTO section_opens (book_id, file, notebook_id, opened_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (book_id, file) DO UPDATE SET opened_at = min(opened_at, excluded.opened_at)`,
  )
  for (const row of moving) insert.run(bookId, row.to, row.notebookId, row.openedAt)
}

function moveProgress(
  db: DatabaseSync,
  bookId: string,
  moves: ReadonlyMap<string, string | null>,
  seen: Tracker,
) {
  const update = db.prepare(
    `UPDATE reading_progress SET section = ?, visited_json = ?, scroll_json = ?
     WHERE book_id = ? AND chapter = ?`,
  )
  for (const progress of bookProgress(db, bookId)) {
    const opened = [
      ...new Set(
        progress.opened.flatMap((file) => {
          const to = follow(moves, file, seen)
          return to === null ? [] : [to]
        }),
      ),
    ]
    const scroll: Record<string, number> = {}
    for (const [file, y] of Object.entries(progress.scroll)) {
      const to = follow(moves, file, seen)
      if (to !== null && scroll[to] === undefined) scroll[to] = y
    }
    const lastFile = progress.lastFile === null ? null : follow(moves, progress.lastFile, seen)
    update.run(lastFile, JSON.stringify(opened), JSON.stringify(scroll), bookId, progress.chapter)
  }
}

function moveAnnotations(
  db: DatabaseSync,
  bookId: string,
  moves: ReadonlyMap<string, string | null>,
  fileOfBlock: ReadonlyMap<string, string>,
) {
  const update = db.prepare('UPDATE annotations SET path = ? WHERE id = ?')
  const rows = db.prepare('SELECT id, path, block_id FROM annotations WHERE source_id = ?')
  for (const row of rows.all(bookId)) {
    const path = String(row.path)
    if (!moves.has(path)) continue
    const to = fileOfBlock.get(String(row.block_id)) ?? moves.get(path) ?? null
    if (to !== null && to !== path) update.run(to, String(row.id))
  }
}

// Re-keys a re-added chapter's study state (recalls, warm-ups, first opens, Reader progress,
// annotation paths) from its old section files to the files that now hold their text.
export function carrySectionState(
  db: DatabaseSync,
  bookId: string,
  before: readonly ChapterPart[],
  after: readonly ChapterPart[],
): CarriedState {
  const moves = sectionMoves(before, after)
  const fileOfBlock = new Map<string, string>()
  for (const part of after) for (const id of part.ids) fileOfBlock.set(id, part.file)
  const seen: Tracker = { moved: new Set(), dropped: new Set() }
  db.exec('BEGIN')
  try {
    moveRows(db, 'section_recalls', bookId, moves, seen)
    moveRows(db, 'section_warmups', bookId, moves, seen)
    moveOpens(db, bookId, moves, seen)
    moveProgress(db, bookId, moves, seen)
    moveAnnotations(db, bookId, moves, fileOfBlock)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  const titleOf = new Map(before.map((part) => [part.file, part.title]))
  return {
    moved: seen.moved.size,
    dropped: [...seen.dropped].map((file) => titleOf.get(file) ?? file),
  }
}
