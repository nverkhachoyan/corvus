import type { AnnotationDto, BookChapterDto } from '@corvus/shared/books'
import { annotationsByBlock, blockBookPages } from './annotate.logic.ts'
import { markedBlocks } from './book.logic.ts'
import { blockPdfPages } from './flags.logic.ts'

/** A section of a chapter read on one page, with its reading copy once it has loaded. */
export type SectionText = { file: string; text: string | undefined }

/** The last printed and PDF page markers in a file: the pages the file after it opens on. */
export function lastPages(text: string): { book: number | null; pdf: number | null } {
  let book: number | null = null
  let pdf: number | null = null
  for (const line of text.split('\n')) {
    if (!line.startsWith('<!--')) continue
    const printed = /book-page:\s*(\d+)/.exec(line)?.[1]
    const full = /full-pdf-page:\s*(\d+)/.exec(line)?.[1]
    if (printed) book = Number(printed)
    if (full) pdf = Number(full)
  }
  return { book, pdf }
}

/**
 * The files of a book's chapter that come before one of its section files, in reading order:
 * the chapter's opening and the sections above it. Empty when the file isn't a section.
 */
export function filesBefore(chapters: readonly BookChapterDto[], file: string): string[] {
  for (const chapter of chapters) {
    const index = chapter.sections.findIndex((s) => s.file === file)
    if (index >= 0) return [chapter.front, ...chapter.sections.slice(0, index).map((s) => s.file)]
  }
  return []
}

/** The printed page the file after these opens on: the last page marker among them. */
export function pageAfter(texts: readonly (string | undefined)[]): number | null {
  let page: number | null = null
  for (const text of texts) page = (text === undefined ? null : lastPages(text).book) ?? page
  return page
}

/**
 * What a page of a chapter looks up by block across its files, in reading order: the file a
 * block is in, and the printed and PDF pages it starts on. A file that opens partway down a page
 * takes that page from the files before it.
 */
export function chapterBlocks(sections: readonly SectionText[]): {
  files: Map<string, string>
  bookPages: Map<string, number>
  pdfPages: Map<string, number>
} {
  const files = new Map<string, string>()
  const bookPages = new Map<string, number>()
  const pdfPages = new Map<string, number>()
  let book: number | null = null
  let pdf: number | null = null
  for (const { file, text } of sections) {
    if (text === undefined) continue
    for (const block of markedBlocks(text)) files.set(block.id, file)
    for (const [block, page] of blockBookPages(text, book)) bookPages.set(block, page)
    for (const [block, page] of blockPdfPages(text, pdf)) pdfPages.set(block, page)
    const last = lastPages(text)
    book = last.book ?? book
    pdf = last.pdf ?? pdf
  }
  return { files, bookPages, pdfPages }
}

/** The learner's marks on any of these files, by block. */
export function chapterAnnotations(
  marks: readonly AnnotationDto[],
  files: readonly string[],
): Map<string, AnnotationDto[]> {
  const all = new Map<string, AnnotationDto[]>()
  for (const file of files) {
    for (const [block, own] of annotationsByBlock(marks, file)) {
      all.set(block, [...(all.get(block) ?? []), ...own])
    }
  }
  return all
}

/**
 * Where the phone bar's arrows go from the section being read (`-1` above the first): the
 * section before and after it, `-1` for the chapter's contents at the top, null for none.
 */
export function adjacentSections(
  current: number,
  count: number,
): { prev: number | null; next: number | null } {
  return {
    prev: current < 0 ? null : current - 1,
    next: current + 1 < count ? current + 1 : null,
  }
}
