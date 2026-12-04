import type { AnnotationDto } from '@corvus/shared'
import { annotationsByBlock, blockBookPages } from './annotate.logic.ts'
import { markedBlocks } from './book.logic.ts'
import { blockPdfPages } from './flags.logic.ts'

/** A section of a chapter read on one page, with its reading copy once it has loaded. */
export type SectionText = { file: string; text: string | undefined }

/**
 * What the chapter page looks up by block across all its sections: the file a block is in, and
 * the printed and PDF pages it starts on.
 */
export function chapterBlocks(sections: readonly SectionText[]): {
  files: Map<string, string>
  bookPages: Map<string, number>
  pdfPages: Map<string, number>
} {
  const files = new Map<string, string>()
  const bookPages = new Map<string, number>()
  const pdfPages = new Map<string, number>()
  for (const { file, text } of sections) {
    if (text === undefined) continue
    for (const block of markedBlocks(text)) files.set(block.id, file)
    for (const [block, page] of blockBookPages(text)) bookPages.set(block, page)
    for (const [block, page] of blockPdfPages(text)) pdfPages.set(block, page)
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
