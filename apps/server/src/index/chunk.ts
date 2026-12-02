import { extname } from 'node:path'

export type Chunk = {
  startLine: number // 1-based inclusive
  endLine: number // 1-based inclusive
  // Markdown: heading path like "Chapter 6 > Notes: indirect blocks".
  // Code: the block's opening line (usually a signature), so symbol names rank well.
  heading: string | null
  text: string // exact source lines startLine..endLine joined with '\n'
}

const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx', '.markdown'])
const CODE_EXTENSIONS = new Set([
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.hpp',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.java',
  '.go',
  '.rs',
])

function splitLines(text: string): string[] {
  const normalized = text.replaceAll('\r', '')
  if (normalized === '') return []
  const content = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  if (content === '') return []
  return content.split('\n')
}

function getExtension(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  if (ext) return ext
  const dotIdx = filePath.lastIndexOf('.')
  if (dotIdx >= 0) {
    return filePath.slice(dotIdx).toLowerCase()
  }
  return ''
}

function windowRange(
  lines: string[],
  startLine: number,
  endLine: number,
  maxLines: number,
  heading: string | null = null,
): Chunk[] {
  if (startLine > endLine) return []
  const totalLines = endLine - startLine + 1
  if (totalLines <= maxLines) {
    const text = lines.slice(startLine - 1, endLine).join('\n')
    if (text.trim() === '') return []
    return [{ startLine, endLine, heading, text }]
  }

  const step = Math.max(1, maxLines - 10)
  const chunks: Chunk[] = []
  let k = 0
  while (true) {
    const wStart = startLine + k * step
    const wEnd = Math.min(endLine, wStart + maxLines - 1)
    const text = lines.slice(wStart - 1, wEnd).join('\n')
    if (text.trim() !== '') {
      chunks.push({
        startLine: wStart,
        endLine: wEnd,
        heading,
        text,
      })
    }
    if (wEnd >= endLine) break
    k++
  }
  return chunks
}

function isOpeningFence(line: string): { char: string; length: number } | null {
  const match = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/)
  if (!match) return null
  const fenceStr = match[1]
  if (!fenceStr) return null
  const fenceChar = fenceStr[0]
  if (!fenceChar) return null
  const fenceLen = fenceStr.length
  const rest = match[2] ?? ''
  if (fenceChar === '`' && rest.includes('`')) return null
  return { char: fenceChar, length: fenceLen }
}

function isClosingFence(line: string, fence: { char: string; length: number }): boolean {
  const regex = new RegExp(`^[ ]{0,3}${fence.char}{${fence.length},}[ \\t]*$`)
  return regex.test(line)
}

function parseAtxHeading(line: string): { level: number; title: string } | null {
  const match = line.match(/^[ ]{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/)
  if (!match) return null
  const hashes = match[1]
  if (!hashes) return null
  const level = hashes.length
  const title = (match[2] ?? '').trim()
  return { level, title }
}

const CONTENTS_HEADING = /^(table of )?contents$/i
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/
const MARKER_LINE = /^\s*<!--.*-->\s*$/
/** The source note Corvus writes under a PDF chapter's title; not the book's words. */
const EXTRACTION_NOTE = /^> Extracted from .* by Corvus's PDF extractor/

/**
 * Where a `## Contents` section's link list ends: past the heading, its list items, blank lines
 * and marker comments. A book's front matter has one (each entry a link and a page), and
 * indexing it would rank the list above the prose it points to; the prose after it stays.
 */
function contentsListEnd(lines: string[], heading: number, end: number): number {
  let line = heading + 1
  while (line <= end) {
    const text = lines[line - 1] ?? ''
    if (text.trim() !== '' && !LIST_ITEM.test(text) && !MARKER_LINE.test(text)) break
    line++
  }
  return line
}

/**
 * Whether a chunk has anything besides headings, blank lines, marker comments and Corvus's own
 * extraction note: a chapter title over its note would otherwise outrank the chapter's prose.
 */
function hasBody(text: string): boolean {
  return text
    .split('\n')
    .some(
      (line) =>
        line.trim() !== '' &&
        !MARKER_LINE.test(line) &&
        !EXTRACTION_NOTE.test(line) &&
        !parseAtxHeading(line),
    )
}

function chunkMarkdown(lines: string[], maxLines: number): Chunk[] {
  return chunkMarkdownSections(lines, maxLines).filter((chunk) => hasBody(chunk.text))
}

function chunkMarkdownSections(lines: string[], maxLines: number): Chunk[] {
  let inFence: { char: string; length: number } | null = null
  const headings: Array<{ line: number; level: number; title: string }> = []

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx] ?? ''
    const lineNum = idx + 1
    if (inFence) {
      if (isClosingFence(line, inFence)) {
        inFence = null
      }
    } else {
      const fence = isOpeningFence(line)
      if (fence) {
        inFence = fence
      } else {
        const heading = parseAtxHeading(line)
        if (heading) {
          headings.push({ line: lineNum, ...heading })
        }
      }
    }
  }

  if (headings.length === 0) {
    return windowRange(lines, 1, lines.length, maxLines, null)
  }

  const chunks: Chunk[] = []
  const firstHeading = headings[0]
  if (firstHeading && firstHeading.line > 1) {
    const preambleEnd = firstHeading.line - 1
    const preambleText = lines.slice(0, preambleEnd).join('\n')
    if (preambleText.trim() !== '') {
      chunks.push(...windowRange(lines, 1, preambleEnd, maxLines, null))
    }
  }

  const headingStack: Array<{ level: number; title: string }> = []
  for (let i = 0; i < headings.length; i++) {
    const current = headings[i]
    if (!current) continue
    while (
      headingStack.length > 0 &&
      (headingStack[headingStack.length - 1]?.level ?? 0) >= current.level
    ) {
      headingStack.pop()
    }
    const next = headings[i + 1]
    const sectionEnd = next ? next.line - 1 : lines.length
    if (CONTENTS_HEADING.test(current.title)) {
      const parent = headingStack.map((h) => h.title).join(' > ') || null
      const start = contentsListEnd(lines, current.line, sectionEnd)
      chunks.push(...windowRange(lines, start, sectionEnd, maxLines, parent))
      continue
    }
    headingStack.push({ level: current.level, title: current.title })
    const headingPath = headingStack.map((h) => h.title).join(' > ')
    chunks.push(...windowRange(lines, current.line, sectionEnd, maxLines, headingPath))
  }

  return chunks
}

/**
 * Bump whenever chunking output changes. Stored versions include it, so the next index run
 * re-chunks every file instead of trusting chunks made by older logic.
 */
export const CHUNKER_VERSION = 3

const MAX_CODE_HEADING = 120

/**
 * The line that opens a block, e.g. `static ssize_t load_buf(ut_handle *handle, ...)`. For a
 * multi-line signature (`) {` or a lone `{`), walk up to the unindented line where it starts.
 */
function blockHeading(lines: string[], block: { startLine: number }): string | null {
  const isCandidate = (line: string): boolean =>
    /^[A-Za-z_#]/.test(line) && !/^(\/\/|\/\*|\*)/.test(line)
  for (let idx = block.startLine - 1; idx >= Math.max(0, block.startLine - 8); idx--) {
    const line = lines[idx] ?? ''
    if (isCandidate(line)) {
      return (
        line
          .replace(/\s*\{\s*$/, '')
          .trim()
          .slice(0, MAX_CODE_HEADING) || null
      )
    }
  }
  return null
}

function chunkCode(lines: string[], maxLines: number): Chunk[] {
  let state: 'NORMAL' | 'BLOCK_COMMENT' | 'STRING_DOUBLE' | 'STRING_SINGLE' = 'NORMAL'
  let depth = 0
  let unbalanced = false

  type Block = {
    startLine: number
    endLine: number
  }
  const blocks: Block[] = []
  let currentBlockStartLine: number | null = null

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const lineNum = lineIdx + 1
    const line = lines[lineIdx] ?? ''

    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      const next = i + 1 < line.length ? line[i + 1] : ''

      if (state === 'NORMAL') {
        if (c === '/' && next === '/') {
          break
        }
        if (c === '/' && next === '*') {
          state = 'BLOCK_COMMENT'
          i++
        } else if (c === '"') {
          state = 'STRING_DOUBLE'
        } else if (c === "'") {
          state = 'STRING_SINGLE'
        } else if (c === '{') {
          if (depth === 0 && currentBlockStartLine === null) {
            currentBlockStartLine = lineNum
          }
          depth++
        } else if (c === '}') {
          depth--
          if (depth < 0) {
            unbalanced = true
          }
        }
      } else if (state === 'BLOCK_COMMENT') {
        if (c === '*' && next === '/') {
          state = 'NORMAL'
          i++
        }
      } else if (state === 'STRING_DOUBLE') {
        if (c === '\\') {
          i++
        } else if (c === '"') {
          state = 'NORMAL'
        }
      } else if (state === 'STRING_SINGLE') {
        if (c === '\\') {
          i++
        } else if (c === "'") {
          state = 'NORMAL'
        }
      }
    }

    if (currentBlockStartLine !== null && depth === 0) {
      blocks.push({
        startLine: currentBlockStartLine,
        endLine: lineNum,
      })
      currentBlockStartLine = null
    }
  }

  if (unbalanced || depth !== 0 || currentBlockStartLine !== null || state !== 'NORMAL') {
    return windowRange(lines, 1, lines.length, maxLines, null)
  }

  if (blocks.length === 0) {
    let start = 1
    let end = lines.length
    while (start <= end && (lines[start - 1] ?? '').trim() === '') {
      start++
    }
    while (end >= start && (lines[end - 1] ?? '').trim() === '') {
      end--
    }
    if (start <= end) {
      return windowRange(lines, start, end, maxLines, null)
    }
    return []
  }

  const chunks: Chunk[] = []
  let lastProcessedLine = 0

  for (const b of blocks) {
    let attachStart = b.startLine
    let p = b.startLine - 1
    if (p > lastProcessedLine && (lines[p - 1] ?? '').trim() !== '') {
      while (p > lastProcessedLine && (lines[p - 1] ?? '').trim() !== '') {
        attachStart = p
        p--
      }
    }

    // Gap between lastProcessedLine and attachStart
    let gapStart = lastProcessedLine + 1
    let gapEnd = attachStart - 1
    while (gapStart <= gapEnd && (lines[gapStart - 1] ?? '').trim() === '') {
      gapStart++
    }
    while (gapEnd >= gapStart && (lines[gapEnd - 1] ?? '').trim() === '') {
      gapEnd--
    }
    if (gapStart <= gapEnd) {
      chunks.push(...windowRange(lines, gapStart, gapEnd, maxLines, null))
    }

    // Block chunk
    chunks.push(...windowRange(lines, attachStart, b.endLine, maxLines, blockHeading(lines, b)))
    lastProcessedLine = b.endLine
  }

  // Trailing lines after last block
  let gapStart = lastProcessedLine + 1
  let gapEnd = lines.length
  while (gapStart <= gapEnd && (lines[gapStart - 1] ?? '').trim() === '') {
    gapStart++
  }
  while (gapEnd >= gapStart && (lines[gapEnd - 1] ?? '').trim() === '') {
    gapEnd--
  }
  if (gapStart <= gapEnd) {
    chunks.push(...windowRange(lines, gapStart, gapEnd, maxLines, null))
  }

  return chunks
}

export function chunkFile(path: string, text: string, opts?: { maxLines?: number }): Chunk[] {
  const lines = splitLines(text)
  if (lines.length === 0) return []

  const maxLines = opts?.maxLines ?? 80
  const ext = getExtension(path)

  if (MARKDOWN_EXTENSIONS.has(ext)) {
    return chunkMarkdown(lines, maxLines)
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return chunkCode(lines, maxLines)
  }
  return windowRange(lines, 1, lines.length, maxLines, null)
}
