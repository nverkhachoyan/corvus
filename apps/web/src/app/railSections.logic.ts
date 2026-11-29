export type RailSection = 'sources' | 'chats'

/** Which rail sections are open, and which was opened last (it wins when only one fits). */
export type RailSections = { sources: boolean; chats: boolean; last: RailSection }

export const DEFAULT_SECTIONS: RailSections = { sources: true, chats: true, last: 'sources' }

/** Share of the height the Sources section gets when both are open. */
export const SPLIT_DEFAULT = 0.6
/** Neither section shrinks below this many pixels while both are open. */
export const SECTION_MIN_PX = 112

export function parseSections(raw: string | null): RailSections {
  if (!raw) return DEFAULT_SECTIONS
  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('sources' in parsed) ||
      !('chats' in parsed) ||
      typeof parsed.sources !== 'boolean' ||
      typeof parsed.chats !== 'boolean'
    ) {
      return DEFAULT_SECTIONS
    }
    const last: RailSection = 'last' in parsed && parsed.last === 'chats' ? 'chats' : 'sources'
    return { sources: parsed.sources, chats: parsed.chats, last }
  } catch {
    return DEFAULT_SECTIONS
  }
}

/**
 * Opens or closes one section. With `exclusive` (the phone's rail drawer) opening one closes
 * the other; otherwise they are independent.
 */
export function toggleSection(
  state: RailSections,
  section: RailSection,
  exclusive: boolean,
): RailSections {
  const open = visibleSections(state, exclusive)[section]
  if (open) return { ...state, [section]: false }
  if (exclusive) {
    return { sources: section === 'sources', chats: section === 'chats', last: section }
  }
  return { ...state, [section]: true, last: section }
}

/** What is actually shown: in exclusive mode only the last opened of two open sections. */
export function visibleSections(
  state: RailSections,
  exclusive: boolean,
): { sources: boolean; chats: boolean } {
  if (exclusive && state.sources && state.chats) {
    return { sources: state.last === 'sources', chats: state.last === 'chats' }
  }
  return { sources: state.sources, chats: state.chats }
}

/** Keeps the split inside 0–1 and both sections at least `SECTION_MIN_PX` tall. */
export function clampSplit(split: number, totalPx: number): number {
  if (!Number.isFinite(split)) return SPLIT_DEFAULT
  if (totalPx <= SECTION_MIN_PX * 2) return 0.5
  const min = SECTION_MIN_PX / totalPx
  return Math.min(Math.max(split, min), 1 - min)
}

export function parseSplit(raw: string | null): number {
  const value = raw === null ? Number.NaN : Number.parseFloat(raw)
  return Number.isFinite(value) && value > 0 && value < 1 ? value : SPLIT_DEFAULT
}

export type SectionHeights = { sources: number; chats: number }

/**
 * Pixel heights for two open sections, or null when both fit at their natural height (then
 * Chats sits right under Sources). When they don't fit, a section shorter than its share of the
 * split keeps its natural height and the other takes the rest; otherwise the split decides.
 */
export function sectionHeights(
  split: number,
  totalPx: number,
  natural: SectionHeights,
): SectionHeights | null {
  if (natural.sources + natural.chats <= totalPx) return null
  const share = Math.round(clampSplit(split, totalPx) * totalPx)
  if (natural.sources <= share)
    return { sources: natural.sources, chats: totalPx - natural.sources }
  if (natural.chats <= totalPx - share)
    return { sources: totalPx - natural.chats, chats: natural.chats }
  return { sources: share, chats: totalPx - share }
}
