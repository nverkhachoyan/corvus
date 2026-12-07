import type { BookDto } from '@corvus/shared/books'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import type { Source } from '../sources/index.ts'
import { type BlockKind, fileBlocks } from './split.ts'

export const BOOK_META_FILE = 'book.yaml'

const sectionSchema = z.object({
  file: z.string().regex(/^ch\d+\/\d+-[a-z0-9-]+\.md$/, 'a section is ch<NN>/<NN>-<slug>.md'),
  slug: z.string().min(1),
  title: z.string().min(1),
  block: z.string().regex(/^b[0-9a-f]{6,}$/),
  pages: z.string().nullish(),
  anchors: z.array(z.string()).default([]),
  generated: z.boolean().optional(),
})

const chapterSchema = z.object({
  id: z.string().regex(/^ch\d+$/),
  title: z.string().min(1),
  block: z.string().regex(/^b[0-9a-f]{6,}$/),
  pages: z.string().nullish(),
  front: z.string().min(1),
  anchors: z.array(z.string()).default([]),
  original: z.object({ file: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  sections: z.array(sectionSchema).min(1),
})

export const bookMetaSchema = z.object({
  title: z.string().min(1),
  author: z.string(),
  origin: z
    .object({
      kind: z.string().min(1),
      folder: z.string().nullish(),
      file: z.string().nullish(),
      sha256: z.string().nullish(),
      url: z.string().nullish(),
    })
    .nullish(),
  chapters: z.array(chapterSchema).min(1),
})

export type BookMeta = z.infer<typeof bookMetaSchema>

/** Parses `book.yaml`, or throws with the first problem in it. */
export function parseBookMeta(text: string): BookMeta {
  let value: unknown
  try {
    value = parseYaml(text)
  } catch (err) {
    throw new Error(`${BOOK_META_FILE}: ${err instanceof Error ? err.message : String(err)}`)
  }
  const result = bookMetaSchema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(
      `${BOOK_META_FILE}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'invalid'}`.trim(),
    )
  }
  return result.data
}

/** A book source as the reader sees it, read from its `book.yaml`. */
export async function readBook(source: Source): Promise<BookDto> {
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  return {
    id: source.id,
    title: meta.title,
    author: meta.author,
    fromPdf: meta.origin?.kind === 'pdf',
    chapters: meta.chapters.map((c) => ({
      id: c.id,
      title: c.title,
      block: c.block,
      pages: c.pages ?? null,
      front: c.front,
      anchors: c.anchors,
      sections: c.sections.map((s) => ({
        file: s.file,
        slug: s.slug,
        title: s.title,
        block: s.block,
        pages: s.pages ?? null,
        anchors: s.anchors,
        ...(s.generated ? { generated: true } : {}),
      })),
    })),
  }
}

/** A block of a book's reading copy as it is now. */
export type BookBlock = {
  id: string
  /** Its file, e.g. `ch06/01-disks-and-disk-partitions.md`. */
  file: string
  chapter: string
  hash: string
  kind: BlockKind
  /** Set when it heads a section or names a chapter. */
  heads: 'section' | 'chapter' | null
}

/** Every block of a book, by id, read from its reading copy and its markers. */
export async function bookBlocks(source: Source): Promise<Map<string, BookBlock>> {
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  const blocks = new Map<string, BookBlock>()
  for (const chapter of meta.chapters) {
    const sectionHeads = new Set(chapter.sections.map((s) => s.block))
    for (const file of [chapter.front, ...chapter.sections.map((s) => s.file)]) {
      for (const { id: blockId, hash, block } of fileBlocks(await source.read(file))) {
        blocks.set(blockId, {
          id: blockId,
          file,
          chapter: chapter.id,
          hash,
          kind: block.kind,
          heads:
            blockId === chapter.block ? 'chapter' : sectionHeads.has(blockId) ? 'section' : null,
        })
      }
    }
  }
  return blocks
}
