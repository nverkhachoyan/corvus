import type { AnnotationDto, BookDto } from '@corvus/shared/books'

/** The tags on a set of annotations with how many carry each, most used first. */
export function tagCounts(annotations: readonly AnnotationDto[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const a of annotations) for (const t of a.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

/** Where an annotation sits, as a reader names it: `Chapter 6 · Disks`. */
export function placeLabel(book: BookDto | undefined, path: string): string {
  for (const chapter of book?.chapters ?? []) {
    if (chapter.front === path) return chapter.title
    const section = chapter.sections.find((s) => s.file === path)
    if (section) return `${chapter.title} · ${section.title}`
  }
  return path
}
