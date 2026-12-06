/**
 * How a tool call reads in the chat: a verb, what it acted on and a short outcome, e.g.
 * Searched "statx birth time" · 5 hits, or Read [The statx() System Call · p. 279].
 */
export type ToolKind =
  | 'read'
  | 'search'
  | 'list'
  | 'sources'
  | 'changes'
  | 'git'
  | 'contents'
  | 'marks'
  | 'explorer'
  | 'quiz'
  | 'cards'
  | 'aside'
  | 'edit'
  | 'other'

export type ToolTarget = { kind: 'ref'; ref: string } | { kind: 'text'; text: string } | null

export type ToolDescription = {
  kind: ToolKind
  verb: string
  target: ToolTarget
  /** An outcome read from the result, e.g. `5 hits` or `8 questions`. */
  detail: string | null
  /** Whether the raw parameters are worth showing (only for tools Corvus doesn't know). */
  showInput: boolean
  /** Whether the result is worth showing when expanded. */
  showOutput: boolean
}

const PREFIXES = ['mcp__corvus__', 'corvus__']

/** A tool's own name without the harness's prefix: `mcp__corvus__read` reads as `read`. */
export function toolName(rawName: string): string {
  for (const prefix of PREFIXES) {
    if (rawName.startsWith(prefix)) return rawName.slice(prefix.length)
  }
  return rawName
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(input: Record<string, unknown>, key: string): string | null {
  const value = input[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** A search result line starts with its ref: `book:ch06/01-disks.md#L18-73  [reference] …`. */
const HIT_LINE_RE = /^[a-z0-9][a-z0-9-]*:\S+#L\d/

function count(output: string | null, re: RegExp): number | null {
  if (output === null) return null
  return output.split('\n').filter((line) => re.test(line)).length
}

function savedCount(output: string | null, unit: string): string | null {
  const n = output ? new RegExp(`with (\\d+) ${unit}`).exec(output)?.[1] : undefined
  return n ? plural(Number(n), unit.replace(/s$/, '')) : null
}

export function describeToolCall(
  rawName: string,
  input: unknown,
  output: string | null,
  isError: boolean,
): ToolDescription {
  const name = toolName(rawName)
  const args = isRecord(input) ? input : {}
  const ok = output !== null && !isError
  const base = { detail: null, showInput: false, showOutput: true }

  switch (name) {
    case 'read': {
      const ref = str(args, 'ref')
      return { ...base, kind: 'read', verb: 'Read', target: ref ? { kind: 'ref', ref } : null }
    }
    case 'search': {
      const query = str(args, 'query')
      const hits = ok ? count(output, HIT_LINE_RE) : null
      return {
        ...base,
        kind: 'search',
        verb: 'Searched',
        target: query ? { kind: 'text', text: `“${query}”` } : null,
        detail: !ok
          ? null
          : output?.startsWith('No results')
            ? 'no hits'
            : hits
              ? plural(hits, 'hit')
              : null,
      }
    }
    case 'list': {
      const ref = str(args, 'ref')
      return {
        ...base,
        kind: 'list',
        verb: 'Listed',
        target: ref ? { kind: 'text', text: ref.endsWith(':') ? ref.slice(0, -1) : ref } : null,
      }
    }
    case 'sources':
      return { ...base, kind: 'sources', verb: 'Looked up the sources', target: null }
    case 'recent_changes': {
      const source = str(args, 'source')
      return {
        ...base,
        kind: 'changes',
        verb: 'Checked recent changes',
        target: source ? { kind: 'text', text: `in ${source}` } : null,
      }
    }
    case 'git': {
      const command = str(args, 'command')
      const source = str(args, 'source')
      const rawArgs = Array.isArray(args.args)
        ? args.args.filter((a): a is string => typeof a === 'string' && a.length > 0)
        : []
      const argSummary = rawArgs.join(' ')
      const detail =
        argSummary.length === 0
          ? null
          : argSummary.length > 48
            ? `${argSummary.slice(0, 47)}…`
            : argSummary
      return {
        ...base,
        kind: 'git',
        verb: command ? `Ran git ${command}` : 'Ran git',
        target: source ? { kind: 'text', text: `in ${source}` } : null,
        detail,
      }
    }
    case 'book_toc': {
      const chapter = str(args, 'chapter')
      return {
        ...base,
        kind: 'contents',
        verb: chapter ? 'Opened the sections of' : 'Opened the contents',
        target: chapter ? { kind: 'text', text: chapter } : null,
      }
    }
    case 'list_annotations': {
      const tag = str(args, 'tag')
      const marks = ok ? count(output, /^- /) : null
      return {
        ...base,
        kind: 'marks',
        verb: tag ? 'Looked up your marks tagged' : 'Looked up your marks',
        target: tag ? { kind: 'text', text: tag } : null,
        detail: marks === null ? null : marks === 0 ? 'none' : plural(marks, 'mark'),
      }
    }
    case 'render_explorer': {
      const title = str(args, 'title')
      return {
        ...base,
        kind: 'explorer',
        verb: 'Built an explorer',
        target: title ? { kind: 'text', text: `“${title}”` } : null,
        showOutput: isError,
      }
    }
    case 'save_quiz':
    case 'save_flashcards': {
      const quiz = name === 'save_quiz'
      const title = str(args, 'title')
      const replacing = Boolean(str(args, 'replaces'))
      return {
        ...base,
        kind: quiz ? 'quiz' : 'cards',
        verb: replacing
          ? quiz
            ? 'Regenerated quiz'
            : 'Regenerated flashcards'
          : quiz
            ? 'Saved a quiz'
            : 'Saved flashcards',
        target: title ? { kind: 'text', text: `“${title}”` } : null,
        detail: ok ? savedCount(output, quiz ? 'questions' : 'cards') : null,
        showOutput: isError,
      }
    }
    case 'pin_aside': {
      const title = str(args, 'title')
      return {
        ...base,
        kind: 'aside',
        verb: 'Pinned an aside',
        target: title ? { kind: 'text', text: `“${title}”` } : null,
      }
    }
    case 'edit_file':
    case 'write_file': {
      const ref = str(args, 'ref')
      const action = ok
        ? /^edit e[0-9a-f]+: (edited|created|rewrote) /.exec(output ?? '')?.[1]
        : null
      const verb = !ok
        ? name === 'edit_file'
          ? 'Tried to edit'
          : 'Tried to write'
        : action === 'created'
          ? 'Created'
          : action === 'rewrote'
            ? 'Rewrote'
            : 'Edited'
      return {
        ...base,
        kind: 'edit',
        verb,
        target: ref ? { kind: 'ref', ref } : null,
        showOutput: isError,
      }
    }
    default:
      return {
        ...base,
        kind: 'other',
        verb: name.replace(/_/g, ' '),
        target: null,
        showInput: Object.keys(args).length > 0 || (input !== undefined && !isRecord(input)),
      }
  }
}

const SUMMARY_VERBS: Partial<Record<ToolKind, [string, string]>> = {
  read: ['read', 'read'],
  search: ['searched', 'searched'],
  list: ['listed', 'listed'],
  sources: ['checked sources', 'checked sources'],
  changes: ['checked changes', 'checked changes'],
  git: ['ran git', 'ran git'],
  contents: ['opened contents', 'opened contents'],
  marks: ['looked up marks', 'looked up marks'],
  explorer: ['built an explorer', 'built explorers'],
  quiz: ['saved a quiz', 'saved quizzes'],
  cards: ['saved flashcards', 'saved flashcards'],
  aside: ['pinned an aside', 'pinned asides'],
  edit: ['edited', 'edited'],
}

/** Kinds that read best with a count: `read 5`, `searched 2`. */
const COUNTED: ReadonlySet<ToolKind> = new Set(['read', 'search', 'list', 'edit', 'git'])

/**
 * The collapsed line under an answer: `Searched 2 · read 5 · saved a quiz`, in the order the
 * tools were first used. Tools Corvus doesn't know count together at the end.
 */
export function toolCallsSummary(kinds: readonly ToolKind[]): string {
  const counts = new Map<ToolKind, number>()
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  const parts: string[] = []
  for (const [kind, n] of counts) {
    const verbs = SUMMARY_VERBS[kind]
    if (!verbs) continue
    const [one, many] = verbs
    parts.push(COUNTED.has(kind) ? `${one} ${n}` : n === 1 ? one : many)
  }
  const other = counts.get('other') ?? 0
  if (other > 0) parts.push(plural(other, 'other tool'))
  const shown = parts.length > 4 ? [...parts.slice(0, 3), `${parts.length - 3} more`] : parts
  const text = shown.join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
