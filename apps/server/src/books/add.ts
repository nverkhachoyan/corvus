import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { stringify as stringifyYaml } from 'yaml'
import { type IndexStats, indexPath, indexSource } from '../index/index.ts'
import { addSource, getSource, loadSource } from '../registry.ts'
import {
  type BookFile,
  type IngestPdf,
  listBookPaths,
  type Source,
  writeBook,
  writeBookChapter,
} from '../sources/index.ts'
import { type BuiltBook, buildBook } from './build.ts'
import {
  type BookEditInput,
  blockOfFlag,
  flagImagePath,
  listEdits,
  listOverrides,
  replaceChapterFlags,
  saveEdits,
} from './flags.ts'
import { BOOK_META_FILE, type BookMeta, parseBookMeta } from './meta.ts'
import { applyOverrides, keepHyphenFlags, shiftFlags, splicePages } from './patch.ts'
import {
  alignBlocks,
  assignBlockIds,
  chapterBodyStart,
  chapterHasSectionHeadings,
  fileBlocks,
  type MarkedBlock,
  type SectionSplit,
  scanBlocks,
  splitLines,
} from './split.ts'
import { readChaptersDir, readTranscription, type Transcription } from './transcription.ts'

export type AddBookResult = {
  id: string
  root: string
  chapter: string
  sections: number
  blocks: number
  figures: number
  /** Whether the chapter was in the book already and was replaced. */
  replaced: boolean
  /** Flags the chapter came with: still open, and settled before on the same block. */
  flags: { open: number; settled: number }
  /** The person's fixes replayed on the new text, and those whose old text wasn't found. */
  overrides: { applied: number; missed: number }
  /** The agent's recorded edits replayed on pages whose extracted text is the same. */
  agentEdits: number
  /** Of the chapter's old blocks, how many kept their ids (0 for a new chapter). */
  kept: number
  oldBlocks: number
  index: IndexStats
}

/** A chapter's files inside a book: its reading copy, its figures and its original. */
function chapterFiles(chapter: BookMeta['chapters'][number]): (path: string) => boolean {
  return (path) =>
    path.startsWith(`${chapter.id}/`) ||
    path.startsWith(`assets/${chapter.id}/`) ||
    path.startsWith(`flags/${chapter.id}/`) ||
    path === chapter.original.file
}

const READING_COPY = /^ch\d+\/.+\.md$/

/** Agent crops kept in the book, read back when a re-extract still cites them. */
async function carriedAgentFigures(
  root: string,
  chapterId: string,
  text: string,
  figureNames: ReadonlySet<string>,
): Promise<{ name: string; data: Buffer }[]> {
  let names: string[] = []
  try {
    names = await readdir(join(root, 'assets', chapterId))
  } catch {
    return []
  }
  const out: { name: string; data: Buffer }[] = []
  for (const name of names) {
    if (name.startsWith('.') || !name.includes('-agent-figure-') || figureNames.has(name)) continue
    if (!text.includes(name)) continue
    out.push({ name, data: await readFile(join(root, 'assets', chapterId, name)) })
  }
  return out
}

function countChunks(db: DatabaseSync, sourceId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM chunks WHERE source_id = ?').get(sourceId)
  if (!row || typeof row !== 'object' || !('count' in row)) return 0
  const count = row.count
  if (typeof count === 'number') return count
  if (typeof count === 'bigint') return Number(count)
  return 0
}

/** Indexes the reading-copy files that changed and stamps `last_indexed_at`. */
async function indexPaths(
  db: DatabaseSync,
  source: Source,
  paths: readonly string[],
): Promise<IndexStats> {
  const counts = { added: 0, updated: 0, removed: 0, unchanged: 0 }
  for (const path of paths) {
    counts[await indexPath(db, source, path)] += 1
  }
  db.prepare('UPDATE sources SET last_indexed_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    source.id,
  )
  return { ...counts, chunks: countChunks(db, source.id) }
}

type ChapterPlan = {
  chapterId: string
  built: BuiltBook
  transcription: Transcription
  agentApplied: number
  overridesApplied: number
  overridesMissed: number
}

/**
 * Maps an existing chapter's generated section splits onto updated chapter text by aligning old
 * and new body blocks. Returns undefined when the new text now has `##` headings or no splits match.
 */
function carryCustomSplits(
  chapterId: string,
  text: string,
  oldSections: readonly { block: string; title: string }[],
  oldBody: readonly { id: string; hash: string }[],
): SectionSplit[] | undefined {
  const blocks = assignBlockIds(chapterId, scanBlocks(splitLines(text)))
  if (chapterHasSectionHeadings(blocks)) return undefined
  const newBody = blocks.slice(chapterBodyStart(blocks))
  if (newBody.length === 0 || oldBody.length === 0) return undefined
  const match = alignBlocks(
    oldBody.map((b) => b.hash),
    newBody.map((b) => b.hash),
  )
  const oldToNew = new Map<number, MarkedBlock>()
  match.forEach((oldIdx, newIdx) => {
    const nb = newBody[newIdx]
    if (oldIdx !== null && nb && !oldToNew.has(oldIdx)) oldToNew.set(oldIdx, nb)
  })
  const splits: SectionSplit[] = []
  const seenBlocks = new Set<string>()
  for (const s of oldSections) {
    const oldIdx = oldBody.findIndex((b) => b.id === s.block)
    if (oldIdx < 0) continue
    const mapped = oldToNew.get(oldIdx)
    if (!mapped || seenBlocks.has(mapped.id)) continue
    seenBlocks.add(mapped.id)
    splits.push({ block: mapped.id, title: s.title })
  }
  return splits.length > 0 ? splits : undefined
}

/**
 * One chapter ready to write: overrides and accepted agent edits replayed, figures carried,
 * checks passed. The PDF bytes are included only when `pdfData` is set.
 */
async function planChapter(
  db: DatabaseSync,
  input: {
    id: string
    folder: string
    chapter: string
    title: string
    author: string
    pdf?: IngestPdf
    pdfData?: Buffer
    transcription?: Transcription
    oldMeta: BookMeta | null
    oldRoot: string | null
    previous?: ReadonlyMap<string, readonly { id: string; hash: string }[]>
    /** Explicit splits to apply; `[]` resets custom splits; undefined carries existing ones. */
    splits?: readonly SectionSplit[]
    /** Existing chapter's generated sections and body blocks, for carrying splits across edits. */
    carriedSplits?: {
      sections: readonly { block: string; title: string }[]
      oldBody: readonly { id: string; hash: string }[]
    }
    /** Where a new book came from, when not a PDF or a transcription folder (a website). */
    origin?: NonNullable<BookMeta['origin']>
  },
): Promise<ChapterPlan> {
  const chapterId = `ch${input.chapter}`
  const read = input.transcription ?? (await readTranscription(input.folder, input.chapter))
  const fresh = input.oldMeta !== null && !input.transcription
  const overrides = fresh ? listOverrides(db, input.id, chapterId) : []
  const recorded = fresh
    ? listEdits(db, input.id, chapterId).filter(
        (edit) =>
          edit.status === 'accepted' &&
          !overrides.some(
            (override) =>
              override.pdfPage === edit.pdfPage &&
              edit.oldText.includes(override.oldText) &&
              !edit.newText.includes(override.oldText),
          ),
      )
    : []
  const agent = splicePages(read.text, recorded)
  const replayed = applyOverrides(agent.text, overrides)
  const changedText = agent.applied > 0 || replayed.edits.length > 0
  const figureNames = new Set(read.figures.map((figure) => figure.name))
  const carried = input.oldRoot
    ? await carriedAgentFigures(input.oldRoot, chapterId, replayed.text, figureNames)
    : []
  const transcription: Transcription = {
    ...read,
    text: replayed.text,
    bytes: changedText ? Buffer.from(replayed.text, 'utf8') : read.bytes,
    figures: [...read.figures, ...carried],
    flags:
      read.flags &&
      shiftFlags(
        [
          ...shiftFlags(read.flags, agent.edits),
          ...keepHyphenFlags(read.flags, agent.text, agent.edits),
        ],
        replayed.edits,
      ),
  }
  const origin: NonNullable<BookMeta['origin']> = input.pdf
    ? { kind: 'pdf', file: input.pdf.file, sha256: input.pdf.sha256 }
    : input.origin
      ? input.origin
      : input.transcription && input.oldMeta?.origin
        ? input.oldMeta.origin
        : { kind: 'transcription', folder: input.folder }
  const effectiveSplits =
    input.splits !== undefined
      ? input.splits
      : input.carriedSplits
        ? carryCustomSplits(
            chapterId,
            transcription.text,
            input.carriedSplits.sections,
            input.carriedSplits.oldBody,
          )
        : undefined
  const built = buildBook({
    chapter: input.chapter,
    transcription,
    title: input.title,
    author: input.author,
    origin,
    pdf: input.pdf && input.pdfData ? { file: input.pdf.file, data: input.pdfData } : undefined,
    previous: input.previous,
    splits: effectiveSplits,
  })
  if (built.errors.length > 0) throw new Error(built.errors.join('\n'))
  return {
    chapterId,
    built,
    transcription,
    agentApplied: agent.applied,
    overridesApplied: replayed.edits.length,
    overridesMissed: replayed.missed,
  }
}

function flagRows(plan: ChapterPlan) {
  return (plan.transcription.flags ?? []).map((flag) => ({
    block: blockOfFlag(plan.built.split, flag),
    kind: flag.kind,
    reason: flag.reason,
    pdfPage: flag.pdf_page,
    image: flagImagePath(plan.chapterId, flag.image),
  }))
}

/**
 * Splits one chapter of a transcription folder into a book and registers and indexes it. A new
 * id makes a new book, written whole. An existing book gains the chapter, or with `replace` has
 * it replaced, and only that chapter's files and `book.yaml` are written: blocks keep their ids
 * where they are unchanged or changed in place (reuseBlockIds), so asides stay on their passages
 * and those whose passage changed read as stale. Nothing is written unless the new reading copy
 * passes its checks.
 */
export async function addBook(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    folder: string
    chapter: string
    title?: string
    author?: string
    booksDir: string
    replace?: boolean
    /** Set when the folder is a PDF extraction job. */
    pdf?: IngestPdf
    /** The chapter as it is to be written, instead of reading it from `folder`. */
    transcription?: Transcription
    /** The agent pass's edits from the job, kept with the book. */
    edits?: readonly BookEditInput[]
    /**
     * Changes to the old blocks the new ones are lined up with (reuseBlockIds). `drop`: a block
     * joined into the one above, left out so the joined block keeps the upper one's id.
     * `rehash`: a block whose fix is undone, given the hash of the text it goes back to, so it
     * keeps its id.
     */
    lineUp?: { drop?: string; rehash?: { id: string; hash: string } }
    /** Agent-chosen section splits for a chapter without `##` headings (`[]` resets custom splits). */
    splits?: readonly SectionSplit[]
  },
): Promise<AddBookResult> {
  if (!/^\d{2}$/.test(input.chapter)) throw new Error(`--chapter is two digits, e.g. 06`)
  // Check the folder first, so a mistyped path isn't reported as a missing --title.
  if (!input.transcription) await readChaptersDir(input.folder)
  const chapterId = `ch${input.chapter}`
  const existing = getSource(db, input.id)
  if (existing && existing.notebookId !== input.notebookId) {
    throw new Error(`Source id ${input.id} is already used in notebook ${existing.notebookId}`)
  }
  if (existing && existing.kind !== 'book') {
    throw new Error(`Source ${input.id} exists and isn't a book`)
  }

  let oldMeta: BookMeta | null = null
  let previous: Map<string, { id: string; hash: string }[]> | undefined
  let oldChapter: BookMeta['chapters'][number] | undefined
  if (existing) {
    const source = await loadSource(db, input.id)
    oldMeta = parseBookMeta(await source.read(BOOK_META_FILE))
    oldChapter = oldMeta.chapters.find((c) => c.id === chapterId)
    if (oldChapter && !input.replace) {
      throw new Error(`${input.id} already has ${chapterId} (use --replace to update it)`)
    }
    if (oldChapter) {
      previous = new Map()
      const { drop, rehash } = input.lineUp ?? {}
      const blocksOf = async (file: string) =>
        fileBlocks(await source.read(file))
          .filter((b) => b.id !== drop)
          .map((b) => (b.id === rehash?.id ? { ...b, hash: rehash.hash } : b))
      previous.set('front', await blocksOf(oldChapter.front))
      for (const section of oldChapter.sections) {
        previous.set(section.slug, await blocksOf(section.file))
      }
    }
  }
  const title = input.title ?? oldMeta?.title
  const author = input.author ?? oldMeta?.author ?? ''
  if (!title) throw new Error('A new book needs --title')

  const pdfRel = input.pdf ? `original/${input.pdf.file}` : null
  const oldPaths = existing ? await listBookPaths(existing.rootPath) : []
  const havePdf = pdfRel !== null && oldPaths.includes(pdfRel)
  const pdfData = input.pdf && !havePdf ? await readFile(input.pdf.path) : undefined
  const carriedSplits =
    input.splits === undefined &&
    oldChapter &&
    previous &&
    oldChapter.sections.some((s) => s.generated)
      ? {
          sections: oldChapter.sections.map((s) => ({ block: s.block, title: s.title })),
          oldBody: oldChapter.sections.flatMap((s) => previous.get(s.slug) ?? []),
        }
      : undefined
  const plan = await planChapter(db, {
    id: input.id,
    folder: input.folder,
    chapter: input.chapter,
    title,
    author,
    pdf: input.pdf,
    pdfData,
    transcription: input.transcription,
    oldMeta,
    oldRoot: existing?.rootPath ?? null,
    previous,
    splits: input.splits,
    carriedSplits,
  })
  const { built, transcription } = plan

  let root: string
  let changedPaths: string[] = []
  if (oldMeta && existing) {
    const builtChapter = built.meta.chapters[0]
    if (!builtChapter) throw new Error(`No chapter built for ${chapterId}`)
    const meta: BookMeta = {
      ...built.meta,
      chapters: [...oldMeta.chapters.filter((c) => c.id !== chapterId), builtChapter].sort((a, b) =>
        a.id.localeCompare(b.id),
      ),
    }
    const files: BookFile[] = [
      { path: BOOK_META_FILE, data: stringifyYaml(meta, { lineWidth: 0 }) },
      ...built.files.filter((file) => file.path !== BOOK_META_FILE),
    ]
    const writing = new Set(files.map((file) => file.path))
    const replaced = oldChapter ? chapterFiles(oldChapter) : () => false
    const remove = oldPaths.filter((path) => replaced(path) && !writing.has(path))
    root = await writeBookChapter(input.booksDir, input.id, files, remove)
    changedPaths = [...files.map((file) => file.path), ...remove].filter((path) =>
      READING_COPY.test(path),
    )
  } else {
    root = await writeBook(input.booksDir, input.id, built.files)
  }

  const source = existing
    ? await loadSource(db, input.id)
    : await addSource(db, {
        id: input.id,
        notebookId: input.notebookId,
        kind: 'book',
        rootPath: root,
      })
  // A chapter written from its own text (a fix) keeps its flags; an extraction brings new ones.
  const flags = transcription.flags
    ? replaceChapterFlags(db, input.id, chapterId, flagRows(plan))
    : { open: 0, settled: 0 }
  saveEdits(
    db,
    input.id,
    (input.edits ?? []).filter((edit) => edit.chapter === chapterId),
  )
  const index = existing
    ? await indexPaths(db, source, changedPaths)
    : await indexSource(db, source)
  const parts = [built.split.front, ...built.split.sections]
  return {
    id: input.id,
    root,
    chapter: chapterId,
    sections: built.split.sections.length,
    blocks: parts.reduce((n, p) => n + p.blocks.length, 0),
    figures: transcription.figures.length,
    replaced: oldChapter !== undefined,
    flags,
    overrides: { applied: plan.overridesApplied, missed: plan.overridesMissed },
    agentEdits: plan.agentApplied,
    kept: built.kept,
    oldBlocks: previous ? [...previous.values()].reduce((n, l) => n + l.length, 0) : 0,
    index,
  }
}

/**
 * Adds every chapter of a new book in one write, one flag transaction and one index pass.
 * The book must not exist yet; a chapter of a book that does is `addBook`.
 */
export async function addBookChapters(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    folder: string
    chapters: readonly string[]
    title: string
    author?: string
    booksDir: string
    pdf?: IngestPdf
    edits?: readonly BookEditInput[]
    origin?: NonNullable<BookMeta['origin']>
    /** Agent-chosen section splits keyed by chapter id (`chNN`) or two-digit number (`NN`). */
    splitsByChapter?: ReadonlyMap<string, readonly SectionSplit[]>
  },
): Promise<{ id: string; root: string; chapters: string[]; flags: number; index: IndexStats }> {
  if (input.chapters.length === 0) throw new Error('A book needs a chapter')
  for (const chapter of input.chapters) {
    if (!/^\d{2}$/.test(chapter)) throw new Error('--chapter is two digits, e.g. 06')
  }
  if (getSource(db, input.id)) throw new Error(`Source id ${input.id} already exists`)
  const title = input.title.trim()
  if (!title) throw new Error('A book needs a title')
  const author = (input.author ?? '').trim()
  const pdfData = input.pdf ? await readFile(input.pdf.path) : undefined
  const plans: ChapterPlan[] = []
  for (const chapter of input.chapters) {
    const splits = input.splitsByChapter?.get(`ch${chapter}`) ?? input.splitsByChapter?.get(chapter)
    plans.push(
      await planChapter(db, {
        id: input.id,
        folder: input.folder,
        chapter,
        title,
        author,
        pdf: input.pdf,
        pdfData,
        oldMeta: null,
        oldRoot: null,
        origin: input.origin,
        splits,
      }),
    )
  }
  const chapters = plans.map((plan) => {
    const chapter = plan.built.meta.chapters[0]
    if (!chapter) throw new Error(`No chapter built for ${plan.chapterId}`)
    return chapter
  })
  chapters.sort((a, b) => a.id.localeCompare(b.id))
  const first = plans[0]
  if (!first) throw new Error('A book needs a chapter')
  const meta: BookMeta = { ...first.built.meta, title, author, chapters }
  const pdfRel = input.pdf ? `original/${input.pdf.file}` : null
  const files: BookFile[] = [{ path: BOOK_META_FILE, data: stringifyYaml(meta, { lineWidth: 0 }) }]
  const seen = new Set<string>([BOOK_META_FILE])
  for (const plan of plans) {
    for (const file of plan.built.files) {
      if (file.path === BOOK_META_FILE || file.path === pdfRel || seen.has(file.path)) continue
      seen.add(file.path)
      files.push(file)
    }
  }
  if (pdfRel && pdfData) files.push({ path: pdfRel, data: pdfData })
  const root = await writeBook(input.booksDir, input.id, files)
  const source = await addSource(db, {
    id: input.id,
    notebookId: input.notebookId,
    kind: 'book',
    rootPath: root,
  })
  let flags = 0
  db.exec('BEGIN')
  try {
    for (const plan of plans) {
      if (!plan.transcription.flags) continue
      flags += replaceChapterFlags(
        db,
        input.id,
        plan.chapterId,
        flagRows(plan),
        new Date().toISOString(),
        false,
      ).open
    }
    saveEdits(db, input.id, input.edits ?? [])
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  const index = await indexSource(db, source)
  return {
    id: input.id,
    root,
    chapters: chapters.map((chapter) => chapter.id),
    flags,
    index,
  }
}
