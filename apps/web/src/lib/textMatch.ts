// Only the Latin, Greek and Cyrillic accent marks: stripping every \p{M} would erase vowel signs
// in scripts such as Devanagari.
const ACCENT_MARKS = /[̀-ͯ]/g

export function foldText(text: string): string {
  return text.normalize('NFKD').replace(ACCENT_MARKS, '').toLowerCase()
}

export function includesFolded(haystack: string, needle: string): boolean {
  return foldText(haystack).includes(foldText(needle))
}
