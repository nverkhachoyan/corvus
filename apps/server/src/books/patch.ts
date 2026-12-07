import type { ExtractedFlag } from './flags.ts'

type OverrideEdit = { line: number; oldLines: number; newLines: number }

const lineCount = (text: string): number => text.split('\n').length

export function findLines(text: string, needle: string, from: number, nth = 0): number {
  let seen = 0
  let at = text.indexOf(needle, from)
  while (at >= 0) {
    const startsLine = at === 0 || text[at - 1] === '\n'
    const end = at + needle.length
    const endsLine = end === text.length || text[end] === '\n' || text[end] === '\r'
    if (startsLine && endsLine) {
      if (seen === nth) return at
      seen++
    }
    at = text.indexOf(needle, at + 1)
  }
  return -1
}

export function applyOverrides(
  text: string,
  overrides: readonly { oldText: string; newText: string }[],
): { text: string; edits: OverrideEdit[]; missed: number } {
  let out = text
  const edits: OverrideEdit[] = []
  let missed = 0
  for (const o of overrides) {
    const at = findLines(out, o.oldText, 0)
    if (at < 0) {
      missed++
      continue
    }
    edits.push({
      line: lineCount(out.slice(0, at)) - 1,
      oldLines: lineCount(o.oldText),
      newLines: lineCount(o.newText),
    })
    out = out.slice(0, at) + o.newText + out.slice(at + o.oldText.length)
  }
  return { text: out, edits, missed }
}

// Drops flags inside replaced spans and shifts later flags by the line delta.
export function shiftFlags(
  flags: readonly ExtractedFlag[],
  edits: readonly OverrideEdit[],
): ExtractedFlag[] {
  const out: ExtractedFlag[] = []
  for (const f of flags) {
    let line = f.line
    let fixed = false
    if (line !== null) {
      for (const e of edits) {
        if (line >= e.line && line < e.line + e.oldLines) fixed = true
        else if (line >= e.line + e.oldLines) line += e.newLines - e.oldLines
      }
    }
    if (!fixed) out.push({ ...f, line })
  }
  return out
}

// Hyphen flags inside agent-edited spans stay open because line-end hyphenation is wording.
export function keepHyphenFlags(
  flags: readonly ExtractedFlag[],
  text: string,
  edits: readonly OverrideEdit[],
): ExtractedFlag[] {
  const lines = text.split('\n')
  const squash = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const out: ExtractedFlag[] = []
  for (const f of flags) {
    if (f.kind !== 'hyphen' || f.line === null) continue
    let line = f.line
    for (const e of edits) {
      if (line >= e.line && line < e.line + e.oldLines) {
        const word = squash(/“([^”]+)”/.exec(f.reason)?.[1] ?? '')
        let at = e.line
        for (let i = e.line; word && i < e.line + e.newLines; i++) {
          if (squash(lines[i] ?? '').includes(word)) {
            at = i
            break
          }
        }
        while (at > e.line && (lines[at - 1] ?? '').trim() !== '') at--
        out.push({ ...f, line: at })
        break
      }
      if (line >= e.line + e.oldLines) line += e.newLines - e.oldLines
    }
  }
  return out
}

// Mirrors `pdf-extract`'s `page_markdown` boundaries so agent diffs splice cleanly.
export function pageSpan(text: string, pdfPage: number): { start: number; end: number } | null {
  const marks = [...text.matchAll(/^<!-- source: .*?full-pdf-page: (\d+) .*?-->\n/gm)]
  for (let k = 0; k < marks.length; k++) {
    const m = marks[k]
    if (!m || Number(m[1]) !== pdfPage) continue
    const start = (m.index ?? 0) + m[0].length
    const next = marks[k + 1]
    let end = text.length
    if (next) {
      // The next page's anchor, when it's the line right above its comment, starts that page.
      const at = next.index ?? text.length
      const anchor = text.lastIndexOf('\n<a id=', at)
      const oneLine = anchor >= start && !text.slice(anchor + 1, at - 1).includes('\n')
      end = oneLine ? anchor + 1 : at
    }
    return { start, end }
  }
  return null
}

export function splicePages(
  text: string,
  pages: readonly { pdfPage: number; oldText: string; newText: string }[],
): { text: string; edits: OverrideEdit[]; applied: number } {
  let out = text
  const edits: OverrideEdit[] = []
  let applied = 0
  for (const p of [...pages].sort((a, b) => a.pdfPage - b.pdfPage)) {
    const span = pageSpan(out, p.pdfPage)
    if (!span || out.slice(span.start, span.end) !== p.oldText) continue
    edits.push({
      line: out.slice(0, span.start).split('\n').length - 1,
      oldLines: p.oldText.split('\n').length,
      newLines: p.newText.split('\n').length,
    })
    out = out.slice(0, span.start) + p.newText + out.slice(span.end)
    applied++
  }
  return { text: out, edits, applied }
}
