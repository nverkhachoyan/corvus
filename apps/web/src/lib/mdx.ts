/**
 * MDX turned into plain Markdown for the file preview. Components can't be rendered without
 * running the source project's code, so `import`/`export` blocks, JSX tags and `{expressions}`
 * are dropped and the text between tags is kept. Code blocks and code spans stay as written.
 */
export function mdxToMarkdown(source: string): string {
  const out: string[] = []
  let prose: string[] = []
  let fence: { char: string; length: number } | null = null
  let inEsm = false

  const flush = () => {
    if (prose.length > 0) out.push(stripJsx(prose.join('\n')))
    prose = []
  }

  for (const line of source.split('\n')) {
    if (fence !== null) {
      out.push(line)
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)
      const run = close?.[1]
      if (run && run[0] === fence.char && run.length >= fence.length) fence = null
      continue
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (open) {
      flush()
      fence = { char: open[0] ?? '`', length: open.length }
      out.push(line)
      continue
    }
    if (inEsm) {
      // An ESM block runs to the next blank line, as in MDX.
      if (line.trim() === '') {
        inEsm = false
        prose.push(line)
      }
      continue
    }
    if (/^(import|export)[\s{*]/.test(line)) {
      inEsm = true
      continue
    }
    prose.push(line)
  }
  flush()
  return out.join('\n')
}

function stripJsx(text: string): string {
  let result = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '\\' && i + 1 < text.length) {
      result += text.slice(i, i + 2)
      i += 2
      continue
    }
    if (c === '`') {
      const end = codeSpanEnd(text, i)
      result += text.slice(i, end)
      i = end
      continue
    }
    if (c === '<') {
      const end = text.startsWith('<!--', i) ? commentEnd(text, i) : tagEnd(text, i)
      if (end !== -1) {
        i = end
        continue
      }
    }
    if (c === '{') {
      const end = balancedEnd(text, i, '{', '}')
      if (end !== -1) {
        i = end
        continue
      }
    }
    result += c
    i += 1
  }
  return result
}

/** End of a code span opened at `start`, or just past the backtick run when it never closes. */
function codeSpanEnd(text: string, start: number): number {
  let runEnd = start
  while (text[runEnd] === '`') runEnd += 1
  const run = text.slice(start, runEnd)
  let search = runEnd
  while (search < text.length) {
    const found = text.indexOf(run, search)
    if (found === -1) break
    let after = found + run.length
    if (text[after] !== '`' && text[found - 1] !== '`') return after
    while (text[after] === '`') after += 1
    search = after
  }
  return runEnd
}

function commentEnd(text: string, start: number): number {
  const close = text.indexOf('-->', start + 4)
  return close === -1 ? -1 : close + 3
}

/** End of a JSX tag (or fragment) at `start`, or -1 when the `<` is plain text. */
function tagEnd(text: string, start: number): number {
  let j = start + 1
  if (text[j] === '/') j += 1
  if (text[j] === '>') return j + 1
  const name = /^[A-Za-z][\w.-]*/.exec(text.slice(j, j + 200))
  if (!name) return -1
  j += name[0].length
  const next = text[j]
  if (next === undefined || !/[\s/>]/.test(next)) return -1
  let quote: string | null = null
  let depth = 0
  for (; j < text.length; j += 1) {
    const c = text[j]
    if (quote !== null) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") {
      quote = c
    } else if (c === '{') {
      depth += 1
    } else if (c === '}') {
      depth -= 1
    } else if (c === '>' && depth === 0) {
      return j + 1
    }
  }
  return -1
}

/** End of a balanced `{…}` expression at `start`, skipping JS strings, or -1. */
function balancedEnd(text: string, start: number, open: string, close: string): number {
  let depth = 0
  let quote: string | null = null
  for (let j = start; j < text.length; j += 1) {
    const c = text[j]
    if (quote !== null) {
      if (c === '\\') j += 1
      else if (c === quote) quote = null
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c
    } else if (c === open) {
      depth += 1
    } else if (c === close) {
      depth -= 1
      if (depth === 0) return j + 1
    }
  }
  return -1
}
