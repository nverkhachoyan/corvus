import type { PickUpRowDto } from '@corvus/shared/notebooks'
import type { Route } from '../../state/route.ts'

const MAX_PROMPTS = 4

export function homeMeta(sources: number, createdAt: string): string {
  const parts: string[] = []
  if (sources > 0) parts.push(`${sources} ${sources === 1 ? 'source' : 'sources'}`)
  const created = new Date(createdAt)
  if (!Number.isNaN(created.getTime())) {
    const date = created.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    parts.push(`Created ${date}`)
  }
  return parts.join(' · ')
}

export type OverviewSegment = { text: string; bold: boolean }

export function overviewSegments(text: string): OverviewSegment[] {
  const segments: OverviewSegment[] = []
  const pattern = /\*\*([^*]+)\*\*/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0
    if (at > last) segments.push({ text: text.slice(last, at), bold: false })
    segments.push({ text: match[1] ?? '', bold: true })
    last = at + match[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last), bold: false })
  return segments
}

export function homePrompts(
  fromState: readonly string[],
  fallback: readonly string[],
): readonly string[] {
  return [...new Set([...fromState, ...fallback])].slice(0, MAX_PROMPTS)
}

export function rowRoute(row: PickUpRowDto): Route | null {
  switch (row.kind) {
    case 'continue':
      return {
        view: 'book',
        bookId: row.bookId,
        chapter: row.chapter,
        section: row.section,
        at: row.section && row.block ? { block: row.block } : null,
      }
    case 'tagged':
      return { view: 'book', bookId: row.bookId, chapter: null, section: null, at: null }
    case 'review':
      return { view: 'review', artifactId: row.artifactId }
    case 'repo':
    case 'studyLog':
      return null
  }
}
