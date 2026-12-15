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

type ToolTarget = { kind: 'ref'; ref: string } | { kind: 'text'; text: string } | null

export type ToolDescription = {
  kind: ToolKind
  verb: string
  target: ToolTarget
  detail: string | null
  showInput: boolean
  showOutput: boolean
}

const PREFIXES = ['mcp__corvus__', 'corvus__']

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

const ADDED_CARDS_RE = /^Added (\d+) cards? to "(.+)" \(id [^)]+\)/
const STARTED_DECK_RE = /^Started the deck "(.+)" \(id [^)]+\) with (\d+) cards?\./

function addedCards(output: string): { deck: string; count: number } | null {
  const added = ADDED_CARDS_RE.exec(output)
  if (added) return { deck: added[2] ?? '', count: Number(added[1]) }
  const started = STARTED_DECK_RE.exec(output)
  return started ? { deck: started[1] ?? '', count: Number(started[2]) } : null
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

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
    case 'rework_flashcard': {
      const deck = ok ? /^Reworked card \d+ of "(.+)" \(id /.exec(output ?? '')?.[1] : undefined
      const card = args.card
      return {
        ...base,
        kind: 'cards',
        verb: ok ? 'Reworked a flashcard' : 'Tried to rework a flashcard',
        target: deck ? { kind: 'text', text: `“${deck}”` } : null,
        detail: typeof card === 'number' ? `card ${card}` : null,
        showOutput: isError,
      }
    }
    case 'add_flashcards': {
      const added = ok ? addedCards(output ?? '') : null
      return {
        ...base,
        kind: 'cards',
        verb: !added
          ? 'Tried to add flashcards'
          : added.count === 1
            ? 'Added a flashcard'
            : added.count === 0
              ? 'Already had these flashcards'
              : 'Added flashcards',
        target: added ? { kind: 'text', text: `“${added.deck}”` } : null,
        detail: added && added.count > 1 ? plural(added.count, 'card') : null,
        showOutput: isError,
      }
    }
    case 'read_explorer': {
      const title = ok ? /^Explorer "(.+)" \(id /.exec(output ?? '')?.[1] : undefined
      return {
        ...base,
        kind: 'read',
        verb: 'Looked at the explorer',
        target: title ? { kind: 'text', text: `“${title}”` } : null,
        detail: ok && output?.includes('\nNo saved state') ? 'no saved state' : null,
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
    case 'record_recall': {
      const outcome = str(args, 'outcome')
      return {
        ...base,
        kind: 'contents',
        verb: ok ? 'Noted your recall' : 'Tried to note your recall',
        target: outcome ? { kind: 'text', text: outcome } : null,
        showOutput: isError,
      }
    }
    case 'record_warmup': {
      const questions = args.questions
      const count = Array.isArray(questions) ? questions.length : 0
      return {
        ...base,
        kind: 'contents',
        verb: ok ? 'Saved warm-up questions' : 'Tried to save warm-up questions',
        target: count > 0 ? { kind: 'text', text: `${count} for the Reader` } : null,
        showOutput: isError,
      }
    }
    case 'set_reading_plan': {
      const finishBy = str(args, 'finish_by')
      return {
        ...base,
        kind: 'contents',
        verb: !ok
          ? 'Tried to set a reading plan'
          : finishBy
            ? 'Set a reading plan'
            : 'Removed the reading plan',
        target: finishBy ? { kind: 'text', text: `finish by ${finishBy}` } : null,
        showOutput: isError,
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

const COUNTED: ReadonlySet<ToolKind> = new Set(['read', 'search', 'list', 'edit', 'git'])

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
