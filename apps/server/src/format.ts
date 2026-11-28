/**
 * Prefixes each line with its right-aligned line number and ' │ '.
 * The width of the line number column is determined by the number of digits in the last line number.
 * E.g. startLine 9 for 3 lines → ` 9 │ a`, `10 │ b`, `11 │ c`.
 */
export function formatLines(text: string, startLine: number): string {
  if (text.length === 0) {
    return ''
  }
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  if (lines.length === 0) {
    return ''
  }
  const lastLineNumber = Math.max(startLine, startLine + lines.length - 1)
  const width = String(lastLineNumber).length

  return lines
    .map((line, idx) => {
      const lineNum = String(startLine + idx).padStart(width, ' ')
      return `${lineNum} │ ${line}`
    })
    .join('\n')
}
