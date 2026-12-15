import type { DatabaseSync } from 'node:sqlite'
import {
  isConfirmingTerm,
  isShakyTerm,
  RECALL_OUTCOMES,
  TERM_CONFIRM_DAYS,
  TERM_RESULTS,
  TERM_RETEST_DAYS,
} from '@corvus/shared/books'
import type { ExplorerReport } from '@corvus/shared/explorers'
import { kitModuleLines, MAX_FRAME_HEIGHT } from '@corvus/shared/kit'
import { PODCAST_LENGTHS, PODCAST_VOICES } from '@corvus/shared/podcasts'
import {
  EXERCISE_STATUSES,
  MISCONCEPTION_STATUSES,
  STUDY_LOG_KINDS,
} from '@corvus/shared/study-log'
import { z } from 'zod'
import { addBookCards } from '../artifacts/book-cards.ts'
import { checkCitations } from '../artifacts/citations.ts'
import { reworkFlashcard } from '../artifacts/rework.ts'
import type { ArtifactOrigin } from '../artifacts/save.ts'
import { saveGenerated } from '../artifacts/save.ts'
import {
  flashcardSchema,
  saveFlashcardsInput,
  saveQuizInput,
  scopeSchema,
} from '../artifacts/schemas.ts'
import { createAside } from '../books/asides.ts'
import { readBook } from '../books/meta.ts'
import {
  clearReadingPlan,
  finishByProblem,
  planDayIn,
  planLine,
  planStatus,
  setReadingPlan,
} from '../books/plans.ts'
import { MAX_GAPS_LENGTH, recordRecall } from '../books/recalls.ts'
import {
  MAX_DEFINITION_LENGTH,
  MAX_TERM_LENGTH,
  MAX_TERM_RESULTS,
  MAX_TERMS_PER_SAVE,
  recordTermResults,
  saveTerms,
  type TermInput,
} from '../books/terms.ts'
import {
  MAX_WARMUP_QUESTION_LENGTH,
  MAX_WARMUP_QUESTIONS,
  MIN_WARMUP_QUESTIONS,
  recordWarmup,
} from '../books/warmups.ts'
import { getThread } from '../chat/threads.ts'
import {
  checkExplorerHtml,
  explorerNotebook,
  explorerThread,
  failedAttemptsSince,
  insertExplorer,
  MAX_EXPLORER_HTML,
  waitForReport,
} from '../explorers.ts'
import { formatLines } from '../format.ts'
import { search, shortTermsNotice } from '../index/search.ts'
import { dateIn, type LearnerZone } from '../learner-time.ts'
import { createPodcast, DEFAULT_SPEAKERS } from '../podcasts/store.ts'
import { getSource, listSources, loadSource } from '../registry.ts'
import { type AppliedEdit, applySourceEdit, type EditChange } from '../source-edits.ts'
import { GIT_READ_COMMANDS, GIT_WRITE_COMMANDS } from '../sources/git-commands.ts'
import { formatRef, parseRef, resolveBlock } from '../sources/refs.ts'
import type { Changes, Source } from '../sources/types.ts'
import {
  listStudyLog,
  MAX_BODY_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_REFS,
  MAX_TITLE_LENGTH,
  RECHECK_AFTER_DAYS,
  writeStudyLog,
} from '../study-log.ts'
import { explorerText } from './explorer-view.ts'
import { createFileReads, type FileReads } from './file-reads.ts'
import { reviewHistory, reviewHistoryText } from './review-history.ts'
import { annotationsText, bookSummary, bookToc } from './study.ts'
import { changesText, studyLogText } from './study-log.ts'

export type ToolContext = {
  db: DatabaseSync
  notebookId: string
  loadSource: (id: string) => Promise<Source>
  origin: {
    threadId: string | null
    model: string | null
    // `'web'` causes `render_explorer` to wait for the browser's render report.
    viewer?: 'web' | null
    turnStartedAt?: string | null
    timeZone?: LearnerZone
  }
  explorerWait?: { timeoutMs: number; intervalMs: number }
  fileReads: FileReads
}

export type CorvusTool<S extends z.ZodRawShape = z.ZodRawShape> = {
  name: string
  description: string
  input: S
  // Defaults to true; set false for tools that write to the store or a source.
  readOnly?: boolean
  run(ctx: ToolContext, args: z.infer<z.ZodObject<S>>): Promise<string>
}

const DEFAULT_SEARCH_LIMIT = 8
const MAX_SEARCH_LIMIT = 25
const MAX_READ_LINES = 300
const MAX_READ_BYTES = 24 * 1024
const MAX_GIT_OUTPUT_LINES = 400
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_GIT_OUTPUT_BYTES = 24 * 1024
const MAX_LIST_ENTRIES = 200
const DEFAULT_CHANGES_LIMIT = 10
const MAX_CHANGES_LIMIT = 50
const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]*$/

export function createToolContext(
  db: DatabaseSync,
  notebookId: string,
  origin: ToolContext['origin'] = { threadId: null, model: null },
): ToolContext {
  const cache = new Map<string, Promise<Source>>()
  return {
    db,
    notebookId,
    origin,
    fileReads: createFileReads(db, origin.threadId),
    loadSource(id: string): Promise<Source> {
      const existing = cache.get(id)
      if (existing !== undefined) {
        return existing
      }
      if (getSource(db, id)?.notebookId !== notebookId) {
        return Promise.reject(new Error(`Unknown source: ${id}`))
      }
      const loading = loadSource(db, id).catch((err: unknown) => {
        cache.delete(id)
        throw err
      })
      cache.set(id, loading)
      return loading
    },
  }
}

export function formatChanges(changes: Changes): string {
  const lines: string[] = [`HEAD: ${changes.head ?? 'none'}`]
  for (const commit of changes.commits) {
    lines.push(`${commit.sha.slice(0, 7)} ${commit.date} ${commit.subject}`)
    for (const file of commit.files) {
      const stats =
        file.added === null || file.deleted === null ? 'bin' : `+${file.added} -${file.deleted}`
      lines.push(`  ${stats} ${file.path}`)
    }
  }
  lines.push(changes.uncommitted.length === 0 ? 'uncommitted: none' : 'uncommitted:')
  for (const u of changes.uncommitted) {
    lines.push(`  ${u.status} ${u.path}`)
  }
  if (changes.truncated) {
    lines.push('(older commits not shown)')
  }
  return lines.join('\n')
}

function defineTool<S extends z.ZodRawShape>(tool: CorvusTool<S>): CorvusTool<z.ZodRawShape> {
  const schema = z.object(tool.input)
  return {
    name: tool.name,
    description: tool.description,
    input: tool.input,
    readOnly: tool.readOnly ?? true,
    run(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
      const parsed = schema.parse(args)
      return tool.run(ctx, parsed)
    },
  }
}

function errorCode(err: unknown): string | null {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string') {
    return err.code
  }
  return null
}

function oneLine(message: string): string {
  return message.replace(/\s+/g, ' ').trim()
}

function truncateUtf8(str: string, maxBytes: number): string {
  const buf = Buffer.from(str, 'utf8')
  if (buf.byteLength <= maxBytes) {
    return str
  }
  let end = maxBytes
  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1
  }
  return buf.subarray(0, end).toString('utf8')
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function parseListRef(input: string): { sourceId: string; dirPath: string } {
  const colonIdx = input.indexOf(':')
  if (colonIdx === -1) {
    throw new Error(`Malformed ref (missing ':'): ${input}. Use "source:" or "source:dir/path".`)
  }
  const sourceId = input.slice(0, colonIdx)
  if (!SOURCE_ID_RE.test(sourceId)) {
    throw new Error(`Invalid sourceId in ref: ${sourceId}`)
  }
  const rest = input.slice(colonIdx + 1)
  if (rest.includes('#')) {
    throw new Error(`Directory ref must not include a line range: ${input}`)
  }
  if (rest.includes('\0')) {
    throw new Error(`Invalid path in ref: ${input}`)
  }
  if (rest.startsWith('/')) {
    throw new Error(`Path must be relative to source root: ${input}`)
  }
  const dirPath = rest.replace(/\/+$/, '')
  if (dirPath.split('/').includes('..')) {
    throw new Error(`Path must not contain ".." segments: ${input}`)
  }
  return { sourceId, dirPath }
}

function sourceKindLabel(kind: string): string {
  if (kind === 'file') return 'uploaded file, a copy that does not change'
  if (kind === 'book') {
    return 'book Corvus keeps: a transcription split into sections, all reference; block refs end #b<id>'
  }
  return kind
}

const sourcesTool = defineTool({
  name: 'sources',
  description:
    'List registered study sources (id, kind, and role globs) and what each role means. ' +
    'Call this first when you need valid source ids before using search, read, list, or recent_changes. ' +
    'Content is addressed by ref: "source:relative/path#Lstart-end" (or "source:" to list a source root).',
  input: {},
  async run(ctx) {
    const records = listSources(ctx.db, ctx.notebookId)
    const lines: string[] = [
      'Roles:',
      '  reference = the book and other original texts',
      "  work = the learner's code and notes (default when no glob matches)",
      '  progress = workbenches/checkpoints',
      '',
    ]

    if (records.length === 0) {
      lines.push('Sources: none registered.')
      return lines.join('\n')
    }

    lines.push('Sources:')
    for (const record of records) {
      const editable =
        record.kind === 'git' || record.kind === 'folder'
          ? record.config.readOnly
            ? ', read-only: editing turned off'
            : ', editable'
          : ''
      lines.push(`- ${record.id} (${sourceKindLabel(record.kind)}${editable})`)
      if (record.kind === 'book') {
        const summary = await ctx
          .loadSource(record.id)
          .then((source) => bookSummary(ctx.db, source))
          .catch(() => null)
        if (summary) lines.push(summary)
      }
      const roleRules = record.config.roles
      if (roleRules && roleRules.length > 0) {
        const formatted = roleRules.map((r) => `${r.glob}=${r.role}`).join(', ')
        lines.push(`  roles: ${formatted} (default: work)`)
      } else {
        lines.push('  roles: default (work)')
      }
    }
    return lines.join('\n')
  },
})

const searchTool = defineTool({
  name: 'search',
  description:
    'Full-text search across indexed study sources. Returns ranked chunks with refs ' +
    '("source:path#Lstart-end"), role, heading, and highlighted snippets. ' +
    'Use key terms or exact code identifiers (3+ chars) rather than full questions. ' +
    'Filter with roles: ["reference"] for the book, ' +
    '["work"] for learner code/notes, or ["progress"] for workbenches/checkpoints. ' +
    'Follow up with read(ref) to inspect full context.',
  input: {
    query: z
      .string()
      .min(1)
      .describe('Key terms or identifiers to search for (avoid full questions).'),
    roles: z
      .array(z.enum(['reference', 'work', 'progress']))
      .optional()
      .describe('Optional role filter: reference, work, progress.'),
    sources: z
      .array(z.string().min(1))
      .optional()
      .describe('Optional source id filter (see the sources tool).'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_SEARCH_LIMIT)
      .optional()
      .describe(
        `Maximum number of results to return (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT}).`,
      ),
  },
  async run(ctx, args) {
    const limit = Math.min(args.limit ?? DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT)
    const hits = search(ctx.db, args.query, {
      notebookId: ctx.notebookId,
      roles: args.roles,
      sourceIds: args.sources,
      limit,
    })

    const notice = shortTermsNotice(args.query)
    if (hits.length === 0) {
      return (
        `No results for "${args.query}". ` +
        (notice ? `${notice} ` : '') +
        'Try fewer or different key terms, exact code identifiers (at least 3 characters), ' +
        'or relax role/source filters.'
      )
    }

    const results = hits
      .map((hit) => {
        const headingPart = hit.heading ? `  ${hit.heading}` : ''
        return `${hit.ref}  [${hit.role}]${headingPart}\n  ${hit.snippet}`
      })
      .join('\n\n')
    return notice ? `${notice}\n\n${results}` : results
  },
})

const readTool = defineTool({
  name: 'read',
  description:
    'Read a live file or line range from a source using a ref: "source:relative/path" ' +
    'or "source:relative/path#Lstart-end" (1-based inclusive, e.g. "sysprog:exercises/ch05/last.c#L40-72"). ' +
    `Returns line-numbered text, capped at ${MAX_READ_LINES} lines and ${MAX_READ_BYTES / 1024} KB per call; ` +
    'if truncated, a note indicates the next range to request.',
  input: {
    ref: z
      .string()
      .min(1)
      .describe('File ref in the form "source:path" or "source:path#Lstart-end".'),
  },
  async run(ctx, args) {
    let parsed: ReturnType<typeof parseRef>
    try {
      parsed = parseRef(args.ref)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return `Cannot read "${args.ref}": ${oneLine(msg)}`
    }

    let source: Source
    try {
      source = await ctx.loadSource(parsed.sourceId)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return `Cannot read "${args.ref}": ${oneLine(msg)}`
    }

    let fullText: string
    try {
      parsed = await resolveBlock(source, parsed)
      const version = isEditableKind(source) ? await source.version(parsed.path) : null
      fullText = await source.read(parsed.path, parsed.range)
      if (version !== null) ctx.fileReads.record(source.id, parsed.path, version)
    } catch (err) {
      const code = errorCode(err)
      const baseRef = `${parsed.sourceId}:${parsed.path}`
      if (code === 'ENOENT') {
        return `Cannot read "${baseRef}": file not found.`
      }
      if (code === 'EACCES') {
        return `Cannot read "${baseRef}": permission denied.`
      }
      if (code === 'EISDIR') {
        return `Cannot read "${baseRef}": path is a directory (use the list tool).`
      }
      const msg = err instanceof Error ? err.message : String(err)
      return `Cannot read "${baseRef}": ${oneLine(msg)}`
    }

    const startLine = parsed.range ? parsed.range.start : 1
    if (fullText.length === 0) {
      return `${parsed.sourceId}:${parsed.path}\n(empty file)`
    }

    const lines = fullText.endsWith('\n') ? fullText.slice(0, -1).split('\n') : fullText.split('\n')
    const kept: string[] = []
    let bytes = 0
    let truncatedByLines = false
    let truncatedByBytes = false
    let singleLineTruncated = false

    for (const line of lines) {
      if (kept.length >= MAX_READ_LINES) {
        truncatedByLines = true
        break
      }
      const lineBytes = Buffer.byteLength(line, 'utf8') + (kept.length > 0 ? 1 : 0)
      if (bytes + lineBytes > MAX_READ_BYTES) {
        if (kept.length === 0) {
          kept.push(truncateUtf8(line, MAX_READ_BYTES))
          singleLineTruncated = true
          truncatedByBytes = true
        } else {
          truncatedByBytes = true
        }
        break
      }
      kept.push(line)
      bytes += lineBytes
    }

    const lastShown = startLine + kept.length - 1
    const lastAvailable = startLine + lines.length - 1
    const shownRef = formatRef({
      sourceId: parsed.sourceId,
      path: parsed.path,
      range: { start: startLine, end: lastShown },
    })

    const body = `${shownRef}\n${formatLines(kept.join('\n'), startLine)}`

    if (!truncatedByLines && !truncatedByBytes) {
      return body
    }

    if (singleLineTruncated) {
      if (lastAvailable > startLine) {
        const nextStart = startLine + 1
        const nextEnd = Math.min(nextStart + MAX_READ_LINES - 1, lastAvailable)
        const nextRef = formatRef({
          sourceId: parsed.sourceId,
          path: parsed.path,
          range: { start: nextStart, end: nextEnd },
        })
        return `${body}\n… (line ${startLine} truncated at ${MAX_READ_BYTES / 1024} KB; request ${nextRef} for subsequent lines)`
      }
      return `${body}\n… (line ${startLine} truncated at ${MAX_READ_BYTES / 1024} KB)`
    }

    const nextStart = lastShown + 1
    const nextEnd = Math.min(nextStart + MAX_READ_LINES - 1, lastAvailable)
    const nextRef = formatRef({
      sourceId: parsed.sourceId,
      path: parsed.path,
      range: { start: nextStart, end: nextEnd },
    })
    const reason = truncatedByBytes
      ? `truncated at ${MAX_READ_BYTES / 1024} KB`
      : `truncated at ${MAX_READ_LINES} lines`
    return `${body}\n… (${reason} after line ${lastShown}; request ${nextRef} to continue)`
  },
})

const listTool = defineTool({
  name: 'list',
  description:
    'List immediate children (subdirectories ending with "/" and files with sizes) at a source root ' +
    'or subdirectory. Ref format: "source:" for root or "source:dir/subdir" for a subdirectory ' +
    `(e.g. "sysprog:" or "sysprog:exercises/chapter05"). Capped at ${MAX_LIST_ENTRIES} entries.`,
  input: {
    ref: z
      .string()
      .min(1)
      .describe('Source root ("source:") or directory ref ("source:path/to/dir").'),
  },
  async run(ctx, args) {
    let parsed: { sourceId: string; dirPath: string }
    try {
      parsed = parseListRef(args.ref)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return `Cannot list "${args.ref}": ${oneLine(msg)}`
    }

    let source: Source
    try {
      source = await ctx.loadSource(parsed.sourceId)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return `Cannot list "${args.ref}": ${oneLine(msg)}`
    }

    const entries = await source.list()
    const prefix = parsed.dirPath === '' ? '' : `${parsed.dirPath}/`
    const dirs = new Set<string>()
    const files: { name: string; size: number }[] = []

    for (const entry of entries) {
      if (prefix !== '' && !entry.path.startsWith(prefix)) {
        continue
      }
      const rest = entry.path.slice(prefix.length)
      const slashIdx = rest.indexOf('/')
      if (slashIdx === -1) {
        files.push({ name: rest, size: entry.size })
      } else {
        dirs.add(`${rest.slice(0, slashIdx)}/`)
      }
    }

    const headerRef =
      parsed.dirPath === '' ? `${parsed.sourceId}:` : `${parsed.sourceId}:${parsed.dirPath}/`

    if (dirs.size === 0 && files.length === 0) {
      if (parsed.dirPath !== '' && entries.some((e) => e.path === parsed.dirPath)) {
        return `${parsed.sourceId}:${parsed.dirPath} is a file, not a directory (use the read tool).`
      }
      return `No entries under ${headerRef}`
    }

    const sortedDirs = [...dirs].sort()
    files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

    const allLines: string[] = [
      ...sortedDirs.map((d) => `  ${d}`),
      ...files.map((f) => `  ${f.name}  (${formatSize(f.size)})`),
    ]

    const shown = allLines.slice(0, MAX_LIST_ENTRIES)
    const lines = [headerRef, ...shown]
    if (allLines.length > MAX_LIST_ENTRIES) {
      lines.push(
        `… (${allLines.length - MAX_LIST_ENTRIES} more entries not shown; list a subdirectory to narrow down)`,
      )
    }
    return lines.join('\n')
  },
})

const recentChangesTool = defineTool({
  name: 'recent_changes',
  description:
    'Show recent git commits (SHA, date, subject, file line stats) and uncommitted working-tree ' +
    'changes for git sources. Use this to see what the learner has been working on recently. ' +
    'Omit source to inspect all registered git sources (folder sources are skipped). ' +
    'Pass a commit SHA in since to see only changes after that commit.',
  input: {
    source: z
      .string()
      .min(1)
      .optional()
      .describe('Optional git source id. Omit to inspect all registered git sources.'),
    since: z
      .string()
      .min(1)
      .optional()
      .describe('Optional commit SHA or ref to show commits since.'),
    limit: z
      .number()
      .int()
      .min(0)
      .max(MAX_CHANGES_LIMIT)
      .optional()
      .describe(
        `Maximum commits per source (default ${DEFAULT_CHANGES_LIMIT}, max ${MAX_CHANGES_LIMIT}).`,
      ),
  },
  async run(ctx, args) {
    const limit = Math.min(args.limit ?? DEFAULT_CHANGES_LIMIT, MAX_CHANGES_LIMIT)

    if (args.source !== undefined) {
      const record = getSource(ctx.db, args.source)
      if (record?.notebookId !== ctx.notebookId) {
        return `Unknown source: ${args.source}. Use the sources tool to see registered sources.`
      }
      if (record.kind !== 'git') {
        return `Source "${args.source}" is a folder source (not a git repository), so recent changes are unavailable.`
      }
      const source = await ctx.loadSource(record.id)
      if (typeof source.changesSince !== 'function') {
        return `Source "${args.source}" does not support recent changes.`
      }
      const changes = await source.changesSince({ sinceSha: args.since, limit })
      return `[${source.id}]\n${formatChanges(changes)}`
    }

    const gitRecords = listSources(ctx.db, ctx.notebookId).filter((s) => s.kind === 'git')
    if (gitRecords.length === 0) {
      return 'No git sources registered. (Folder sources do not track git history.)'
    }

    const sections: string[] = []
    for (const record of gitRecords) {
      const source = await ctx.loadSource(record.id)
      if (typeof source.changesSince !== 'function') {
        continue
      }
      const changes = await source.changesSince({ sinceSha: args.since, limit })
      sections.push(`[${source.id}]\n${formatChanges(changes)}`)
    }
    return sections.join('\n\n')
  },
})

function originFor(ctx: ToolContext): ArtifactOrigin {
  // The thread may have been deleted while the session ran; don't fail the save over it.
  const threadId =
    ctx.origin.threadId !== null && getThread(ctx.db, ctx.origin.threadId)
      ? ctx.origin.threadId
      : null
  return { notebookId: ctx.notebookId, threadId, model: ctx.origin.model }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function savedMessage(
  kind: string,
  title: string,
  items: string,
  result: {
    id: string
    provenance: { sourceId: string; path: string; version: string }[]
    replaced: boolean
  },
): string {
  const files = result.provenance.map(
    (p) => `  ${p.sourceId}:${p.path} @ ${p.version.slice(0, 12)}`,
  )
  const headline = result.replaced
    ? `Updated ${kind} "${title}" with ${items} (id ${result.id}). Past attempts and review history were preserved.`
    : `Saved ${kind} "${title}" with ${items} (id ${result.id}).`
  return [
    headline,
    `Provenance (${plural(result.provenance.length, 'file')}):`,
    ...files,
    'The learner can take it from the Library. Do not repeat the answers in chat.',
  ].join('\n')
}

function notSaved(errors: string[]): never {
  throw new Error(
    `Not saved: ${plural(errors.length, 'problem')} found. ` +
      'Fix or drop each one (read the file to get correct line numbers; list_study_log for ' +
      'entry ids) and call again.\n' +
      errors.map((e) => `- ${e}`).join('\n'),
  )
}

const saveQuizTool = defineTool({
  name: 'save_quiz',
  description:
    "Save a multiple-choice quiz on the learner's material to Corvus's library (never to a source). " +
    'Gather and read the material first; every question must be answerable from lines you read and ' +
    'cite them. Citations are checked against the live files and their versions recorded, so ' +
    'an invalid ref rejects the whole save with a list of what to fix. Pass replaces with an ' +
    'existing quiz id to regenerate it in place while preserving past attempts.',
  input: saveQuizInput,
  readOnly: false,
  async run(ctx, args) {
    const result = await saveGenerated(
      ctx.db,
      ctx.loadSource,
      {
        kind: 'quiz',
        title: args.title,
        scope: args.scope,
        payload: { questions: args.questions },
        ...(args.replaces !== undefined ? { replaces: args.replaces } : {}),
      },
      originFor(ctx),
    )
    if (!result.ok) notSaved(result.errors)
    return savedMessage('quiz', args.title, plural(args.questions.length, 'question'), result)
  },
})

const saveFlashcardsTool = defineTool({
  name: 'save_flashcards',
  description:
    "Save a flashcard deck on the learner's material to Corvus's library (never to a source). " +
    'Gather and read the material first; every card must be grounded in lines you read and cite ' +
    'them. Citations are checked against the live files and their versions recorded, so an ' +
    'invalid ref rejects the whole save with a list of what to fix. Pass replaces with an ' +
    'existing deck id to regenerate it in place while preserving past attempts and spaced-repetition scheduling.',
  input: saveFlashcardsInput,
  readOnly: false,
  async run(ctx, args) {
    const result = await saveGenerated(
      ctx.db,
      ctx.loadSource,
      {
        kind: 'flashcards',
        title: args.title,
        scope: args.scope,
        payload: { cards: args.cards },
        ...(args.replaces !== undefined ? { replaces: args.replaces } : {}),
      },
      originFor(ctx),
    )
    if (!result.ok) notSaved(result.errors)
    return savedMessage('flashcard deck', args.title, plural(args.cards.length, 'card'), result)
  },
})

const MAX_SPLIT_CARDS = 3

const reworkFlashcardTool = defineTool({
  name: 'rework_flashcard',
  description:
    'Rewrite one card of a flashcard deck in place, for a card the learner keeps forgetting ' +
    '(list_review_history shows it as "card N" of the deck). Pass the new front, back and ' +
    'citations (checked like save_flashcards). When the card held more than one idea, keep one ' +
    'on it and put the others in add: they go at the end of the deck as new cards. The card ' +
    'keeps its spaced-repetition schedule and review history; its forgotten count starts again. ' +
    'Only after the learner has agreed to the new wording.',
  input: {
    deck: z.string().min(1).describe('The deck id.'),
    card: z
      .number()
      .int()
      .min(1)
      .describe('Card number, from 1, as list_review_history prints it.'),
    ...flashcardSchema.shape,
    add: z
      .array(flashcardSchema)
      .min(1)
      .max(MAX_SPLIT_CARDS)
      .optional()
      .describe('Cards split off from this one, added at the end of the deck.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const result = await reworkFlashcard(
      ctx.db,
      ctx.loadSource,
      {
        deckId: args.deck,
        cardIndex: args.card - 1,
        card: {
          front: args.front,
          back: args.back,
          citations: args.citations,
          ...(args.studyLogIds !== undefined ? { studyLogIds: args.studyLogIds } : {}),
        },
        added: args.add ?? [],
      },
      originFor(ctx),
    )
    if (!result.ok) notSaved(result.errors)
    const forgotten =
      result.lapsesBefore > 0
        ? ` Its forgotten count starts again from 0 (was ${result.lapsesBefore}).`
        : ''
    const added = result.cardCount - result.addedFrom
    const addedLine =
      added === 0
        ? ''
        : ` Added ${plural(added, 'card')} at the end (${
            added === 1
              ? `card ${result.cardCount}`
              : `cards ${result.addedFrom + 1}-${result.cardCount}`
          }), new to spaced review.`
    return (
      `Reworked card ${args.card} of "${result.title}" (id ${args.deck}). It keeps its ` +
      `schedule and review history.${forgotten}${addedLine}`
    )
  },
})

const MAX_ADDED_CARDS = 5

const addFlashcardsTool = defineTool({
  name: 'add_flashcards',
  description:
    "Add cards to the learner's own deck for a book, the one that gathers cards made while " +
    'reading it ("<book>: my cards"; Corvus makes it on first use and starts the next one when ' +
    'it is full). Use it after a "Make a flashcard from this passage." message, or when the ' +
    'learner asks to keep something from a book as a card. book is the book source id. Each card ' +
    'cites the passage it comes from in that book (checked like save_flashcards). A card whose ' +
    'front the deck already asks is skipped. The cards are new to spaced review, so Daily review ' +
    'brings them in.',
  input: {
    book: z.string().min(1).describe('The book source id.'),
    cards: z
      .array(flashcardSchema)
      .min(1)
      .max(MAX_ADDED_CARDS)
      .describe('The cards to add, usually one per idea worth remembering.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const record = getSource(ctx.db, args.book)
    if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
      throw new Error(`Not added: there is no book "${args.book}" in this notebook. Call sources.`)
    }
    const book = await readBook(await ctx.loadSource(record.id))
    const result = await addBookCards(
      ctx.db,
      ctx.loadSource,
      { bookId: record.id, bookTitle: book.title, cards: args.cards },
      originFor(ctx),
    )
    if (!result.ok) notSaved(result.errors)
    const { deck } = result
    const skipped =
      result.skipped.length === 0
        ? ''
        : ` Skipped ${plural(result.skipped.length, 'card')} the deck already asks: ${result.skipped
            .map((front) => `"${front}"`)
            .join(', ')}.`
    if (result.added === 0) {
      return `Added 0 cards to "${deck.title}" (id ${deck.id}).${skipped}`
    }
    const headline = result.started
      ? `Started the deck "${deck.title}" (id ${deck.id}) with ${plural(result.added, 'card')}.`
      : `Added ${plural(result.added, 'card')} to "${deck.title}" (id ${deck.id}), now ${plural(deck.cardCount, 'card')}.`
    return (
      `${headline}${skipped} They are new to spaced review, so Daily review brings them in. ` +
      'The learner sees a link to the deck under your answer.'
    )
  },
})

const EXPLORER_WAIT = { timeoutMs: 10_000, intervalMs: 150 }
const MAX_EXPLORER_ATTEMPTS = 2

const RENDER_EXPLORER_DESCRIPTION = `Put a small interactive page (an explorer) in your answer, at the point in your text where you call it. It writes to Corvus's store, never to a source.

The html is a body fragment (or a full document) that runs in a sandboxed frame as wide as the chat column (about 360px on a phone), touch first.

Libraries (the only ones that load; import them in <script type="module">):
${kitModuleLines().join('\n')}
There is no network: no <script src>, CDN imports, fetch, images, stylesheets or fonts by URL, localStorage, cookies, alert, confirm or prompt. Anything not in the kit fails to load, and Corvus rejects html that tries.

Styling: plain HTML already looks like Corvus in light and dark. Use <p>, <label>, <input type="range">, <select>, <button> (class "primary" for the main action, "quiet" for a link-style one), <fieldset>/<legend> for a control group, and <output class="readout"> for numbers (add class "big" for the headline number). Layout helpers: .row (wrapping flex row), .stack (column), .grid (auto columns), .panel (boxed area). Self-check feedback: .correct / .wrong. .hint and .caption for muted text. Add little CSS of your own; when you need colours, use the theme variables (var(--ink), var(--ink-2), var(--primary), var(--line), var(--surface-2), var(--success), var(--warning), var(--danger)), never fixed colours. For series and categories (lines in a chart, lanes in a timeline, kinds of thing) use var(--cat-1) to var(--cat-6) in that order, and name each with a text label or legend; keep --success, --warning and --danger for right, caution and wrong. For canvas and WebGL read them with corvus.color('--primary') and redraw in corvus.onTheme(fn), which runs when the learner switches theme.

Look: flat, with no gradients, shadows or glow, and font weights 400 and 500 (600 only for a headline number). No title or heading for the explorer itself: Corvus shows the title above it, and explanation belongs in the caption and your answer, not in the html. Round every number you show (x.toFixed(1), Intl.NumberFormat); never print a raw float.

Size: the frame is exactly as tall as your content; it never scrolls. Aim for at most about 600px tall at that width: a stage, 2–4 controls and the readouts. Past ${MAX_FRAME_HEIGHT}px Corvus cuts it off and reports an error. No vh units, position: fixed or full-height layouts (height: 100% on html or body): the frame sizes itself to the content, so they grow without end or stick. SVG: set a viewBox and width 100%. Give a canvas a fixed CSS height. No hover-only interactions; controls need to work by touch.

Input: the wheel and vertical swipes scroll the chat. Wheel events without Ctrl or Cmd never reach your code, so zoom with a slider or buttons, not the wheel (with OrbitControls, set enableZoom = false). Dragging to orbit or move things is fine. A canvas lets vertical swipes through to the chat; one the learner drags in every direction needs class "drag" (OrbitControls does the same itself), and a swipe over it no longer scrolls the chat, so keep such a stage under about 320px tall.

The page API, on window.corvus:
- corvus.state: the last saved state or null (read it at start to restore control positions)
- corvus.saveState(obj): save control positions (JSON, under 16 KB); call it when a control changes
- corvus.color(name): a theme colour, e.g. corvus.color('--primary')
- corvus.onTheme(fn): called after the theme changes; redraw anything that used corvus.color
- corvus.ask(text): put a follow-up question in the learner's composer (they choose to send it), e.g. from a "Why?" button
- corvus.ready(): call once you've drawn, so Corvus can check the render sooner

Animate only with requestAnimationFrame, and keep loops bounded: a page that hangs freezes the learner's chat.

cites: the refs the explorer models (source:path#Lstart-end, as the tools print them), checked like a quiz's citations. Leave it out only for content the sources don't cover, and then say in the caption that it's general knowledge.

After the explorer renders in the learner's browser, the result says whether it rendered cleanly. If it lists errors, fix them and call render_explorer again with the whole corrected html and replaces set to the failed explorer's id. Use replaces too when you revise an explorer at the learner's request. After ${MAX_EXPLORER_ATTEMPTS} failed attempts in a turn, stop and explain in text instead, and say the explorer didn't work. Keep the html under ${MAX_EXPLORER_HTML / 1024} KB; 5–15 KB is typical.`

function renderProblems(report: ExplorerReport): string[] {
  if (report.status === 'empty') {
    return [
      'It rendered without errors but nothing visible was drawn (no element larger than ' +
        '40×40 px, no canvas or svg).',
    ]
  }
  return report.errors.map((e) => {
    const where = e.line !== undefined ? `[line ${e.line} in your HTML] ` : ''
    return `${where}${e.kind === 'error' ? '' : `${e.kind}: `}${e.message}`
  })
}

const renderExplorerTool = defineTool({
  name: 'render_explorer',
  description: RENDER_EXPLORER_DESCRIPTION,
  input: {
    title: z.string().trim().min(1).max(80).describe('Shown above the explorer.'),
    caption: z
      .string()
      .trim()
      .min(1)
      .max(600)
      .describe(
        '1–3 sentences of Markdown under the explorer: what to try and what to notice. ' +
          'Say here when the content is general knowledge and not from the sources.',
      ),
    html: z
      .string()
      .min(1)
      .max(MAX_EXPLORER_HTML)
      .describe('The explorer: an HTML body fragment or a full document.'),
    cites: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('Refs the explorer models, e.g. "book:ch06/01-disks.md#L20-63".'),
    replaces: z
      .string()
      .uuid()
      .optional()
      .describe('The id of an earlier explorer in this chat that this one fixes or revises.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const origin = originFor(ctx)
    const problems = checkExplorerHtml(args.html)
    if (problems.length > 0) {
      throw new Error(
        ['Not rendered: the html would fail in the browser. Fix it and call again.', ...problems]
          .map((p, i) => (i === 0 ? p : `- ${p}`))
          .join('\n'),
      )
    }
    if (args.replaces !== undefined) {
      const thread = explorerThread(ctx.db, args.replaces)
      if (thread === undefined || thread !== origin.threadId) {
        throw new Error(
          `Not rendered: replaces "${args.replaces}" is not an explorer in this chat.`,
        )
      }
    }
    const check = await checkCitations(args.cites ?? [], ctx.loadSource)
    if (check.errors.length > 0) {
      throw new Error(
        `Not rendered: ${plural(check.errors.length, 'citation')} could not be verified. ` +
          'Fix or drop them (read the file to get correct line numbers) and call again.\n' +
          check.errors.map((e) => `- ${e}`).join('\n'),
      )
    }
    const since = ctx.origin.turnStartedAt ?? null
    const failedBefore =
      origin.threadId !== null && since !== null
        ? failedAttemptsSince(ctx.db, origin.threadId, since)
        : 0
    if (failedBefore >= MAX_EXPLORER_ATTEMPTS) {
      throw new Error(
        `Not retrying: ${MAX_EXPLORER_ATTEMPTS} explorers already failed to render in this turn. ` +
          "Explain in text instead, and mention that the explorer didn't work.",
      )
    }

    const id = insertExplorer(ctx.db, {
      notebookId: ctx.notebookId,
      threadId: origin.threadId,
      title: args.title,
      caption: args.caption,
      html: args.html,
      model: origin.model,
      cites: (args.cites ?? []).map((r) => check.normalized.get(r) ?? r),
      provenance: check.provenance,
      replaces: args.replaces ?? null,
    })
    if (ctx.origin.viewer !== 'web' || origin.threadId === null) {
      return `Rendered "${args.title}" (id ${id}).`
    }
    const report = await waitForReport(ctx.db, id, ctx.explorerWait ?? EXPLORER_WAIT)
    if (report === null) {
      return (
        `Rendered "${args.title}" (id ${id}); no viewer confirmed it. ` +
        'If it uses heavy loops, check them.'
      )
    }
    if (report.status === 'ok') {
      return `Rendered "${args.title}" (id ${id}). No errors.`
    }
    const attempt = failedBefore + 1
    const next =
      attempt >= MAX_EXPLORER_ATTEMPTS
        ? "Not retrying: explain in text instead, and mention that the explorer didn't work."
        : `Fix them and call render_explorer again with the corrected html and replaces: "${id}".`
    throw new Error(
      [
        `Explorer "${args.title}" (id ${id}) rendered with errors in the learner's browser ` +
          `(attempt ${attempt} of ${MAX_EXPLORER_ATTEMPTS}). ${next}`,
        'Errors:',
        ...renderProblems(report).map((p) => `- ${p}`),
      ].join('\n'),
    )
  },
})

const readExplorerTool = defineTool({
  name: 'read_explorer',
  description:
    'Read an explorer in this notebook: its title, caption, the passages it models, where it is ' +
    "pinned in the Reader, whether it rendered, and the learner's saved state (where they left " +
    'its controls). Use it when the learner asks about an explorer ("About explorer `<id>`" in ' +
    'their message names one), so you explain what they see at their current settings. ' +
    'include_html adds its html, to explain how it computes something or to build a revised one.',
  input: {
    id: z.string().uuid().describe('The explorer id.'),
    include_html: z.boolean().optional().describe('Also return the html (up to 64 KB).'),
  },
  async run(ctx, args) {
    return explorerText(ctx.db, ctx.notebookId, args.id, {
      includeHtml: args.include_html,
      threadId: ctx.origin.threadId,
      timeZone: ctx.origin.timeZone ?? null,
    })
  },
})

const pinAsideTool = defineTool({
  name: 'pin_aside',
  description:
    'Pin an aside onto a passage of a book in this notebook: a short note (and optionally a built ' +
    "explorer) that the learner sees under that paragraph in the Reader. It writes to Corvus's " +
    'store, never to the book. Only pin when the learner asks for it. block is a block id (b5d20aa) ' +
    'or a ref into the book (book:ch06/01-x.md#b5d20aa or #L20-28); a line ref pins to the block ' +
    'holding its first line. body is short Markdown; cite the book with block refs. explorerId is ' +
    'an explorer you rendered in this notebook (its id from render_explorer).',
  input: {
    book: z.string().min(1).describe('The book source id.'),
    block: z.string().min(1).describe('A block id or a ref into the book.'),
    title: z.string().trim().min(1).max(120).describe('One line, shown on the aside row.'),
    body: z.string().trim().min(1).max(4000).describe('The note, in short Markdown.'),
    kind: z
      .enum(['explain', 'update'])
      .optional()
      .describe('update: the note is newer than the book (e.g. a changed API). Default explain.'),
    explorerId: z.string().uuid().optional().describe('A built explorer to mount in the aside.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const record = getSource(ctx.db, args.book)
    if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
      throw new Error(`Not pinned: there is no book "${args.book}" in this notebook.`)
    }
    if (
      args.explorerId !== undefined &&
      explorerNotebook(ctx.db, args.explorerId) !== ctx.notebookId
    ) {
      throw new Error(`Not pinned: there is no explorer "${args.explorerId}" in this notebook.`)
    }
    const origin = originFor(ctx)
    let pinned: Awaited<ReturnType<typeof createAside>>
    try {
      pinned = await createAside(ctx.db, args.book, {
        at: args.block,
        title: args.title,
        body: args.body,
        kind: args.kind,
        explorerId: args.explorerId ?? null,
        sourceThreadId: origin.threadId,
        by: 'corvus',
      })
    } catch (err) {
      throw new Error(`Not pinned: ${err instanceof Error ? err.message : String(err)}`)
    }
    return (
      `Pinned aside "${args.title}" (id ${pinned.id}) to ` +
      `${pinned.bookId}:${pinned.file}#${pinned.block}. The learner sees it under that ` +
      'paragraph in the Reader.'
    )
  },
})

/** The book section a ref points into, for tools that record something about a section. */
async function bookSection(ctx: ToolContext, text: string) {
  let ref: ReturnType<typeof parseRef>
  try {
    ref = parseRef(text)
  } catch {
    throw new Error(`Not recorded: "${text}" is not a ref. Pass book:path/to/section.md.`)
  }
  const record = getSource(ctx.db, ref.sourceId)
  if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
    throw new Error(`Not recorded: there is no book "${ref.sourceId}" in this notebook.`)
  }
  const book = await readBook(await ctx.loadSource(record.id))
  const chapter = book.chapters.find((c) => c.sections.some((s) => s.file === ref.path))
  const section = chapter?.sections.find((s) => s.file === ref.path)
  if (!chapter || !section) {
    throw new Error(
      `Not recorded: ${ref.sourceId}:${ref.path} is not a section of "${book.title}". ` +
        'book_toc with a chapter lists the section refs.',
    )
  }
  return { record, chapter, section }
}

const recordRecallTool = defineTool({
  name: 'record_recall',
  description:
    "Save your verdict on the learner's free recall of a book section, after you check a " +
    '"Recall check." message (once per section after a "Chapter recall check."), so the Reader ' +
    'shows how well they know it and brings it back for recall on a schedule. section is the ' +
    "section's ref (book:ch06/01-disks.md; a block or line " +
    'ref inside it also works). outcome: solid when the main ideas are right and nothing ' +
    'important is missing or wrong; partial when some main ideas are missing or muddled; shaky ' +
    'when most are missing or wrong. peeked: they looked back at the text while writing. gaps: ' +
    'what they missed or got wrong, in one short line the learner will see next time.',
  input: {
    section: z.string().min(1).describe('A ref to the section that was recalled.'),
    outcome: z.enum(RECALL_OUTCOMES).describe('Your verdict on the recall.'),
    peeked: z.boolean().describe('True if they looked back at the text while writing.'),
    gaps: z
      .string()
      .trim()
      .max(MAX_GAPS_LENGTH)
      .optional()
      .describe('The missed or wrong ideas, one short line. Leave out for a solid recall.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const { record, chapter, section } = await bookSection(ctx, args.section)
    const saved = recordRecall(ctx.db, {
      notebookId: ctx.notebookId,
      bookId: record.id,
      chapter: chapter.id,
      file: section.file,
      outcome: args.outcome,
      peeked: args.peeked,
      gaps: args.gaps ?? '',
      threadId: originFor(ctx).threadId,
    })
    const days = Math.round((Date.parse(saved.dueAt) - Date.parse(saved.recalledAt)) / DAY_MS)
    return (
      `Recorded a ${saved.outcome} recall of "${section.title}" ` +
      `(${record.id}:${section.file}), attempt ${saved.attempts}. ` +
      `The Reader brings it back for recall in ${days === 1 ? '1 day' : `${days} days`}, ` +
      `on ${dateIn(new Date(saved.dueAt), ctx.origin.timeZone ?? null)}.`
    )
  },
})

const recordWarmupTool = defineTool({
  name: 'record_warmup',
  description:
    'Save the warm-up questions you asked after a "Warm-up questions." message, so the Reader ' +
    'shows them above the section while the learner reads and offers to check their guesses ' +
    "afterwards. section is the section's ref (book:ch06/01-disks.md). questions: the same " +
    'questions, worded exactly as in your reply, without answers or hints. After a "Chapter ' +
    'warm-up questions." message, call it once per section you asked about, with its questions.',
  input: {
    section: z.string().min(1).describe('A ref to the section the questions are about.'),
    questions: z
      .array(z.string().trim().min(1).max(MAX_WARMUP_QUESTION_LENGTH))
      .min(MIN_WARMUP_QUESTIONS)
      .max(MAX_WARMUP_QUESTIONS)
      .describe('The warm-up questions, in the order you asked them.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const { record, chapter, section } = await bookSection(ctx, args.section)
    const saved = recordWarmup(ctx.db, {
      notebookId: ctx.notebookId,
      bookId: record.id,
      chapter: chapter.id,
      file: section.file,
      questions: args.questions,
      threadId: originFor(ctx).threadId,
    })
    return (
      `Saved ${saved.questions.length} warm-up questions for "${section.title}" ` +
      `(${record.id}:${section.file}). The Reader shows them above the section.`
    )
  },
})

function refOrNull(text: string): ReturnType<typeof parseRef> | null {
  try {
    return parseRef(text)
  } catch {
    return null
  }
}

const saveKeyTermsTool = defineTool({
  name: 'save_key_terms',
  description:
    "Save key terms of a book to the learner's glossary: each with a short definition and the " +
    'paragraph that introduces it. The Reader marks the first use of each term in a section and ' +
    'shows the definition when it is clicked; the chapter contents page lists them. book is the ' +
    'book source id. cite is a block ref in that book (book:ch06/01-disks.md#b1a2b3c), checked ' +
    'like other citations. A term the book already has (case and accents aside) is replaced.',
  input: {
    book: z.string().min(1).describe('The book source id.'),
    terms: z
      .array(
        z.object({
          term: z
            .string()
            .trim()
            .min(1)
            .max(MAX_TERM_LENGTH)
            .describe('The term as the book writes it, singular, without an article.'),
          definition: z
            .string()
            .trim()
            .min(1)
            .max(MAX_DEFINITION_LENGTH)
            .describe('One or two plain sentences in your own words, true to the book.'),
          cite: z.string().min(1).describe('Block ref of the paragraph that introduces it.'),
        }),
      )
      .min(1)
      .max(MAX_TERMS_PER_SAVE),
  },
  readOnly: false,
  async run(ctx, args) {
    const record = getSource(ctx.db, args.book)
    if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
      throw new Error(`Not saved: there is no book "${args.book}" in this notebook. Call sources.`)
    }
    const errors: string[] = []
    args.terms.forEach((t, i) => {
      const ref = refOrNull(t.cite.trim())
      if (ref?.sourceId !== record.id || !ref.block) {
        errors.push(`term ${i + 1} (${t.term}): cite a paragraph of ${record.id} by block ref`)
      }
    })
    if (errors.length > 0) notSaved(errors)
    const check = await checkCitations(
      args.terms.map((t) => t.cite.trim()),
      ctx.loadSource,
    )
    if (check.errors.length > 0) notSaved(check.errors)
    const book = await readBook(await ctx.loadSource(record.id))
    const terms: TermInput[] = args.terms.flatMap((t) => {
      const ref = parseRef(check.normalized.get(t.cite.trim()) ?? t.cite.trim())
      const chapter = book.chapters.find(
        (c) => c.front === ref.path || c.sections.some((s) => s.file === ref.path),
      )
      if (!chapter || !ref.block) {
        errors.push(`${t.term}: ${ref.path} is not part of a chapter of "${book.title}"`)
        return []
      }
      return [{ ...t, chapter: chapter.id, file: ref.path, block: ref.block }]
    })
    if (errors.length > 0) notSaved(errors)
    const { saved, updated } = saveTerms(ctx.db, {
      notebookId: ctx.notebookId,
      bookId: record.id,
      threadId: originFor(ctx).threadId,
      terms,
    })
    const added = saved.length - updated
    return (
      `Saved ${plural(added, 'new term')}${updated > 0 ? ` and updated ${updated}` : ''} for ` +
      `"${book.title}": ${saved.map((t) => t.term).join(', ')}. The Reader marks them in the ` +
      'text and the chapter contents page lists them.'
    )
  },
})

const recordTermResultsTool = defineTool({
  name: 'record_term_results',
  description:
    "Save how the learner did on a book's key terms, so the Terms tab marks the shaky ones and " +
    'the next drill and recall check ask about them first. Call it once at the end of a key-terms ' +
    'drill ("Test me on these key terms."), with every term you asked; and after a recall check ' +
    'that names key terms, with the terms they used (knew or muddled), not the ones they left ' +
    'out. book is the book source id; term is the term as the glossary writes it. result: knew ' +
    'when they named or used it correctly, muddled when they half had it or mixed it up with ' +
    'another, missed when they could not name it.',
  input: {
    book: z.string().min(1).describe('The book source id.'),
    results: z
      .array(
        z.object({
          term: z.string().trim().min(1).max(MAX_TERM_LENGTH).describe('A saved key term.'),
          result: z.enum(TERM_RESULTS).describe('How the learner did on it.'),
        }),
      )
      .min(1)
      .max(MAX_TERM_RESULTS),
  },
  readOnly: false,
  async run(ctx, args) {
    const record = getSource(ctx.db, args.book)
    if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
      throw new Error(`Not saved: there is no book "${args.book}" in this notebook. Call sources.`)
    }
    const { recorded, unknown } = recordTermResults(ctx.db, record.id, args.results)
    if (recorded.length === 0) {
      throw new Error(
        `Not saved: "${record.id}" has no key term named ${unknown.map((t) => `"${t}"`).join(', ')}. ` +
          'book_toc with a chapter lists the saved terms; save_key_terms adds one.',
      )
    }
    const shaky = recorded.filter(isShakyTerm).map((t) => t.term)
    const confirming = recorded.filter(isConfirmingTerm).map((t) => t.term)
    return [
      `Recorded ${plural(recorded.length, 'term result')}.`,
      shaky.length > 0
        ? `Marked shaky in the Terms tab: ${shaky.join(', ')}. They come back in Daily review (missed ones after ${plural(TERM_RETEST_DAYS.missed, 'day')}, muddled ones after ${plural(TERM_RETEST_DAYS.muddled, 'day')}).`
        : 'All of them known this time.',
      ...(confirming.length > 0
        ? [
            `Known again after slipping before: ${confirming.join(', ')}. They come back in Daily review to check they stuck (after ${TERM_CONFIRM_DAYS.join(', then ')} days) and settle once known ${plural(TERM_CONFIRM_DAYS.length + 1, 'time')} in a row.`,
          ]
        : []),
      ...(unknown.length > 0
        ? [`Not in the glossary, so not recorded: ${unknown.join(', ')}.`]
        : []),
    ].join(' ')
  },
})

const setReadingPlanTool = defineTool({
  name: 'set_reading_plan',
  description:
    'Set, change or remove the date the learner means to finish a book by. The Reader and Daily ' +
    'review then pace the sections they have not opened yet across the days left and show what ' +
    'to read today. Use it when they ask for a plan or name a deadline for a book (an exam, a ' +
    'course week); confirm the date first if they only hinted at one. finish_by is the last day, ' +
    'YYYY-MM-DD, today or later; leave it out to remove the plan.',
  input: {
    source: z.string().min(1).describe('The book source id.'),
    finish_by: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('The last day of the plan, YYYY-MM-DD. Omit to remove the plan.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const record = getSource(ctx.db, args.source)
    if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
      throw new Error(`There is no book "${args.source}" in this notebook. Call sources.`)
    }
    const book = await readBook(await ctx.loadSource(record.id))
    if (args.finish_by === undefined) {
      return clearReadingPlan(ctx.db, record.id)
        ? `Removed the reading plan for "${book.title}".`
        : `"${book.title}" had no reading plan.`
    }
    const day = planDayIn(new Date(), ctx.origin.timeZone ?? null)
    const problem = finishByProblem(args.finish_by, day.date)
    if (problem) throw new Error(`Not set: ${problem}`)
    setReadingPlan(ctx.db, {
      notebookId: ctx.notebookId,
      bookId: record.id,
      finishBy: args.finish_by,
    })
    return `Set. ${planLine(planStatus(ctx.db, book, args.finish_by, day), day.date)}`
  },
})

const bookTocTool = defineTool({
  name: 'book_toc',
  description:
    "A book's outline, so you never need to read book.yaml or a chapter's front matter. Without " +
    'chapter: its title, author, where the learner last read, and every chapter with printed ' +
    'pages, section count, how many sections the learner has opened, how many have flashcards ' +
    "and how many key terms it has. With chapter (an id like ch06): that chapter's sections, each " +
    "with its exact ref to read or cite, printed pages, how many of the learner's marks and asides " +
    'are on it, and how many flashcards (and how many due) cite it; then the key terms saved for ' +
    'the chapter, each with its ref and definition.',
  input: {
    source: z.string().min(1).describe('The book source id.'),
    chapter: z.string().min(1).optional().describe('A chapter id from the outline, e.g. ch06.'),
  },
  async run(ctx, args) {
    const record = getSource(ctx.db, args.source)
    if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
      throw new Error(`There is no book "${args.source}" in this notebook. Call sources.`)
    }
    return bookToc(
      ctx.db,
      ctx.notebookId,
      await ctx.loadSource(args.source),
      args.chapter,
      ctx.origin.timeZone ?? null,
    )
  },
})

const DEFAULT_ANNOTATIONS_LIMIT = 30
const MAX_ANNOTATIONS_LIMIT = 100

const listAnnotationsTool = defineTool({
  name: 'list_annotations',
  description:
    "The learner's own marks on book paragraphs in this notebook: tags (key, confused, revisit, " +
    'question or their own) and short notes, in book order. Each comes with its block ref ' +
    '(source:path#b<id>) to read or cite, its chapter and section, the words they marked (or how ' +
    'the paragraph starts) and their note. Use it for "what I tagged", "my notes", or to quiz, ' +
    'explain or build an explorer from passages they marked; read the blocks before relying on them.',
  input: {
    source: z.string().min(1).optional().describe('A book source id; all books when omitted.'),
    tag: z.string().min(1).optional().describe('Only marks with this tag, e.g. confused.'),
    chapter: z.string().min(1).optional().describe('Only marks in this chapter, e.g. ch06.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_ANNOTATIONS_LIMIT)
      .optional()
      .describe(`How many to show (default ${DEFAULT_ANNOTATIONS_LIMIT}).`),
  },
  async run(ctx, args) {
    if (args.source !== undefined) {
      const record = getSource(ctx.db, args.source)
      if (record?.kind !== 'book' || record.notebookId !== ctx.notebookId) {
        throw new Error(`There is no book "${args.source}" in this notebook. Call sources.`)
      }
    }
    return annotationsText(ctx.db, ctx.notebookId, ctx.loadSource, {
      sourceId: args.source,
      tag: args.tag,
      chapter: args.chapter,
      limit: args.limit ?? DEFAULT_ANNOTATIONS_LIMIT,
    })
  },
})

const DEFAULT_STUDY_LOG_LIMIT = 30
const MAX_STUDY_LOG_LIMIT = 100
const studyLogStatus = z.enum([...MISCONCEPTION_STATUSES, ...EXERCISE_STATUSES])

const listStudyLogTool = defineTool({
  name: 'list_study_log',
  description:
    "The learner's study log in this notebook: misconceptions (open or resolved), insights they " +
    'worked out, exercises with their status, and scope or approach decisions. Each entry shows ' +
    'its [id], kind, status, place, title, body, refs and how it was resolved. Check it before ' +
    'logging, for "where am I" questions alongside progress files and reading progress, and ' +
    `before a quiz or deck (due_recheck: resolved misconceptions at least ${RECHECK_AFTER_DAYS} ` +
    'days old, due a spaced re-check).',
  input: {
    source: z.string().min(1).optional().describe('A source id: entries placed in or citing it.'),
    chapter: z.string().min(1).optional().describe('A chapter, e.g. ch05 or 5.'),
    kind: z.enum(STUDY_LOG_KINDS).optional(),
    status: studyLogStatus.optional(),
    due_recheck: z.boolean().optional().describe('Only resolved misconceptions due a re-check.'),
    query: z.string().min(1).optional().describe('Words that must all appear in an entry.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_STUDY_LOG_LIMIT)
      .optional()
      .describe(`How many to show (default ${DEFAULT_STUDY_LOG_LIMIT}).`),
  },
  async run(ctx, args) {
    const all = listStudyLog(ctx.db, ctx.notebookId, {
      source: args.source,
      chapter: args.chapter,
      kind: args.kind,
      status: args.status,
      dueRecheck: args.due_recheck,
      q: args.query,
    })
    return studyLogText(
      all.slice(0, args.limit ?? DEFAULT_STUDY_LOG_LIMIT),
      all.length,
      ctx.origin.timeZone ?? null,
    )
  },
})

const DEFAULT_REVIEW_LIMIT = 12
const MAX_REVIEW_LIMIT = 50

const listReviewHistoryTool = defineTool({
  name: 'list_review_history',
  description:
    'How the learner is doing in Review: the quiz questions and flashcards in this notebook they ' +
    'have missed, those missed on their latest try first, then by how often. Each item shows its ' +
    'quiz or deck [id], question or card front, how many tries it got and how many missed, what ' +
    'they picked last time on a quiz (and how sure they said they were), whether a card is due, ' +
    'its citations and linked study log ids. Quiz questions they got right but marked as a guess ' +
    'are listed too, and a line sums up how their sure, unsure and guessed answers turned out. For each flashcard deck in spaced review it also gives cards by stage (new, learning, ' +
    'young, mature), how many reviews they remembered over the last 30 days, and how many cards ' +
    'come due within a week. Use it for "what am I weak at", "what should I review", "how am I ' +
    'doing", "why do I keep missing this", ' +
    'and before a quiz or deck meant to target what they struggle with.',
  input: {
    artifact: z.string().min(1).optional().describe('Only this quiz or deck id.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_REVIEW_LIMIT)
      .optional()
      .describe(`How many items to show (default ${DEFAULT_REVIEW_LIMIT}).`),
  },
  async run(ctx, args) {
    const history = reviewHistory(ctx.db, ctx.notebookId, { artifactId: args.artifact })
    if (args.artifact !== undefined && history.quizzes + history.decks === 0) {
      throw new Error(`There is no quiz or deck "${args.artifact}" in this notebook.`)
    }
    return reviewHistoryText(
      history,
      args.limit ?? DEFAULT_REVIEW_LIMIT,
      ctx.origin.timeZone ?? null,
    )
  },
})

const studyLogEntryInput = z
  .object({
    id: z.string().min(1).optional().describe('An existing entry to update; omit to create one.'),
    kind: z.enum(STUDY_LOG_KINDS).optional().describe('Required when creating.'),
    title: z.string().optional().describe(`One line, flashcard-sized (max ${MAX_TITLE_LENGTH}).`),
    body: z
      .string()
      .optional()
      .describe(
        `Short Markdown: the correct idea, the reason, or what's left (max ${MAX_BODY_LENGTH}).`,
      ),
    status: studyLogStatus
      .optional()
      .describe('misconception: open or resolved. exercise: todo, in_progress, done or skipped.'),
    source: z.string().min(1).optional().describe('Source id; derived from refs when omitted.'),
    chapter: z.string().min(1).optional().describe('e.g. ch05; derived from refs when omitted.'),
    exercise: z.string().min(1).optional().describe('Exercise key, e.g. "5.2" (exercises only).'),
    refs: z
      .array(z.string().min(1))
      .max(MAX_REFS)
      .optional()
      .describe('Refs you read that ground the entry, exactly as the tools print them.'),
    note: z
      .string()
      .optional()
      .describe(`Why it changed, e.g. what made it click (max ${MAX_NOTE_LENGTH}).`),
    allow_duplicate: z
      .boolean()
      .optional()
      .describe('Create even though it resembles an existing entry (only if truly different).'),
  })
  .strict()

const logStudyTool = defineTool({
  name: 'log_study',
  description:
    "Create or update entries in the learner's study log (Corvus's store, never a source). " +
    'With id, an entry is a partial update: omitted fields stay as they are; resolve a ' +
    'misconception with status "resolved" and a note on what made it click, or reopen it with ' +
    '"open" when the learner slips back. Without id, it creates one (kind and title required). ' +
    'Kinds: misconception (got something wrong; the correct idea is established), insight ' +
    '(something non-obvious they worked out, not a book summary), exercise (every exercise status, ' +
    'including skipped with the reason in body; exercise key required), decision (a non-exercise ' +
    `scope or approach choice with its reason). Title max ${MAX_TITLE_LENGTH} and body max ` +
    `${MAX_BODY_LENGTH} characters; longer is rejected, never cut. Every ref is checked against ` +
    'the live files; misconceptions and insights need at least one, exercises and decisions may ' +
    'have refs: []. A new entry resembling an existing one of the same kind (or the same ' +
    "exercise) is refused with that entry's id: update it instead, or set allow_duplicate if it " +
    'is genuinely different. The whole call is checked first and written all at once, or not at ' +
    "all. Annotations are the learner's own marks and asides are pinned notes; the study log is " +
    'their learning state across chats.',
  input: {
    entries: z.array(studyLogEntryInput).min(1).max(10),
  },
  readOnly: false,
  async run(ctx, args) {
    const result = await writeStudyLog(
      ctx.db,
      ctx.notebookId,
      args.entries.map((e) => ({
        id: e.id,
        kind: e.kind,
        title: e.title,
        body: e.body,
        status: e.status,
        sourceId: e.source,
        chapter: e.chapter,
        exercise: e.exercise,
        refs: e.refs,
        note: e.note,
        allowDuplicate: e.allow_duplicate,
      })),
      {
        loadSource: ctx.loadSource,
        threadId: originFor(ctx).threadId,
        requireRefs: true,
        dedupe: true,
      },
    )
    if (!result.ok) {
      throw new Error(
        ['Not logged: nothing was saved. Fix these and call again.', ...result.errors]
          .map((line, i) => (i === 0 ? line : `- ${line}`))
          .join('\n'),
      )
    }
    return (
      `${changesText(result.changes)}\n` +
      "The learner sees these under your answer; don't repeat them in prose unless they asked you to save the thread."
    )
  },
})

function parseEditRef(input: string): { sourceId: string; path: string } {
  const ref = parseRef(input)
  if (ref.range || ref.block) {
    throw new Error('Name the whole file, without #L or #b (e.g. "sysprog:src/main.c").')
  }
  return { sourceId: ref.sourceId, path: ref.path }
}

function isEditableKind(source: Source): boolean {
  return source.kind === 'git' || source.kind === 'folder'
}

async function runEdit(ctx: ToolContext, refInput: string, change: EditChange): Promise<string> {
  let target: { sourceId: string; path: string }
  let source: Source
  try {
    target = parseEditRef(refInput)
    source = await ctx.loadSource(target.sourceId)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Not edited: ${oneLine(msg)}`)
  }
  let applied: AppliedEdit
  try {
    applied = await applySourceEdit(ctx.db, {
      source,
      path: target.path,
      change:
        change.kind === 'write'
          ? { ...change, lastRead: ctx.fileReads.last(source.id, target.path) }
          : change,
      threadId: originFor(ctx).threadId,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Not edited (${target.sourceId}:${target.path}): ${oneLine(msg)}`)
  }
  ctx.fileReads.record(applied.edit.sourceId, applied.edit.path, applied.edit.afterVersion)
  return editMessage(applied)
}

// First line format (`edit <id>: ...`) is parsed by the chat UI to render the diff and Undo control.
function editMessage({ edit, action, replacements, range }: AppliedEdit): string {
  const ref = formatRef({ sourceId: edit.sourceId, path: edit.path, range: range ?? undefined })
  const places = replacements > 1 ? `, ${replacements} places` : ''
  return [
    `edit ${edit.id}: ${action} ${ref} (+${edit.added} −${edit.removed}${places})`,
    'The learner sees it under your answer with a diff and Undo; mention what you changed and why in a sentence, not the whole diff.',
  ].join('\n')
}

const EDIT_RULES =
  'Only git and folder sources can be edited, and only when the sources tool lists them as ' +
  "editable. The edit shows as an uncommitted change; stage or commit with the git tool only when the learner asks. Edit the learner's files only when they ask you to."

const editFileTool = defineTool({
  name: 'edit_file',
  description:
    'Change part of a file in a source by replacing exact text. old must match the file ' +
    'exactly, whitespace and indentation included, without the line numbers read prints; read ' +
    'the lines first. It must match once (include a few surrounding lines to make it unique), ' +
    'or set replace_all to change every match. Returns the changed lines as a ref. ' +
    EDIT_RULES,
  input: {
    ref: z.string().min(1).describe('The file: "source:relative/path", no #L range.'),
    old: z.string().min(1).describe('Exact text to replace.'),
    new: z.string().describe('Replacement text (may be empty to delete old).'),
    replace_all: z.boolean().optional().describe('Replace every match instead of exactly one.'),
  },
  readOnly: false,
  run(ctx, args) {
    return runEdit(ctx, args.ref, {
      kind: 'replace',
      old: args.old,
      new: args.new,
      all: args.replace_all,
    })
  },
})

const writeFileTool = defineTool({
  name: 'write_file',
  description:
    'Write a whole text file in a source: creates it (and its folders), or replaces an ' +
    'existing file only with overwrite, and only after you have read the file as it is now in ' +
    'this chat (a save, undo or git command since your last read means reading it again). ' +
    'Prefer edit_file for changes to an existing file. ' +
    EDIT_RULES,
  input: {
    ref: z.string().min(1).describe('The file: "source:relative/path", no #L range.'),
    content: z.string().describe('The full file content.'),
    overwrite: z.boolean().optional().describe('Replace the file if it already exists.'),
  },
  readOnly: false,
  run(ctx, args) {
    return runEdit(ctx, args.ref, {
      kind: 'write',
      text: args.content,
      overwrite: args.overwrite,
    })
  },
})

function capGitOutput(text: string): string {
  if (text.length === 0) {
    return '(no output)'
  }
  const lines = text.split('\n')
  const kept: string[] = []
  let bytes = 0
  let truncatedByLines = false
  let truncatedByBytes = false

  for (const line of lines) {
    if (kept.length >= MAX_GIT_OUTPUT_LINES) {
      truncatedByLines = true
      break
    }
    const lineBytes = Buffer.byteLength(line, 'utf8') + (kept.length > 0 ? 1 : 0)
    if (bytes + lineBytes > MAX_GIT_OUTPUT_BYTES) {
      if (kept.length === 0) {
        kept.push(truncateUtf8(line, MAX_GIT_OUTPUT_BYTES))
      }
      truncatedByBytes = true
      break
    }
    kept.push(line)
    bytes += lineBytes
  }

  if (!truncatedByLines && !truncatedByBytes) {
    return kept.join('\n')
  }
  const reason = truncatedByBytes
    ? `${MAX_GIT_OUTPUT_BYTES / 1024} KB`
    : `${MAX_GIT_OUTPUT_LINES} lines`
  return `${kept.join('\n')}\n… (output truncated at ${reason}; narrow with -n, --stat, a path, or a commit range)`
}

const gitTool = defineTool({
  name: 'git',
  description:
    'Run an allowlisted git command in a git source repository. ' +
    `Read-only commands work on any git source: ${GIT_READ_COMMANDS.join(', ')}, plus read forms ` +
    'of branch, tag, stash (list/show), and reflog (show). ' +
    `Local write commands require an editable git source: ${GIT_WRITE_COMMANDS.join(', ')}, ` +
    'plus write forms of branch, tag, and stash (push/pop/apply). ' +
    'Remote commands (push, pull, fetch), interactive flags, and destructive flags (--hard, -f, -D) ' +
    "are blocked. The repository's hooks don't run, so a commit skips pre-commit checks. " +
    'Only run write commands when the learner asks.',
  input: {
    source: z.string().min(1).describe('Git source id (see the sources tool).'),
    command: z
      .string()
      .min(1)
      .describe(
        'Git subcommand (e.g. status, diff, log, show, blame, branch, add, commit, switch).',
      ),
    args: z
      .array(z.string())
      .optional()
      .describe('Optional arguments passed directly to git (no shell expansion).'),
  },
  readOnly: false,
  async run(ctx, args) {
    const record = getSource(ctx.db, args.source)
    if (record?.notebookId !== ctx.notebookId) {
      throw new Error(
        `Unknown source: ${args.source}. Use the sources tool to see registered sources.`,
      )
    }
    if (record.kind !== 'git') {
      throw new Error(`Source "${args.source}" is a ${record.kind} source (not a git repository).`)
    }
    const source = await ctx.loadSource(record.id)
    if (typeof source.git !== 'function') {
      throw new Error(`Source "${args.source}" does not support git commands.`)
    }
    const result = await source.git(args.command, args.args ?? [])
    const combined = [result.stdout.trimEnd(), result.stderr.trimEnd()]
      .filter((part) => part.length > 0)
      .join('\n')
    return capGitOutput(combined)
  },
})

const createPodcastTool = defineTool({
  name: 'create_podcast',
  description:
    'Enqueue a background two-host audio overview (podcast) from selected notebook sources or topics. ' +
    'Returns the queued podcast id immediately; synthesis runs in the background.',
  input: {
    title: z.string().trim().min(1).max(120).optional().describe('Optional episode title.'),
    scope: scopeSchema,
    length: z.enum(PODCAST_LENGTHS).optional().describe('short, standard (default), or deep.'),
    focus: z
      .string()
      .trim()
      .max(1000)
      .optional()
      .describe('Optional focus or instructions for the hosts.'),
    voices: z
      .array(z.enum(PODCAST_VOICES))
      .length(2)
      .optional()
      .describe('Optional pair of Gemini prebuilt voices for Host1 and Host2.'),
  },
  readOnly: false,
  async run(ctx, args) {
    const podcast = createPodcast(ctx.db, {
      notebookId: ctx.notebookId,
      threadId: ctx.origin.threadId,
      title: args.title ?? (args.scope.query || 'Audio overview'),
      scope: args.scope,
      options: {
        length: args.length ?? 'standard',
        ...(args.focus ? { focus: args.focus } : {}),
        speakers:
          args.voices?.[0] && args.voices[1]
            ? [
                { speaker: 'Host1', name: DEFAULT_SPEAKERS[0].name, voice: args.voices[0] },
                { speaker: 'Host2', name: DEFAULT_SPEAKERS[1].name, voice: args.voices[1] },
              ]
            : DEFAULT_SPEAKERS,
      },
    })
    return `Queued podcast "${podcast.title}" (id ${podcast.id}). It will generate in the background and appear in the Library.`
  },
})

export const corvusTools: readonly CorvusTool<z.ZodRawShape>[] = [
  sourcesTool,
  searchTool,
  readTool,
  listTool,
  recentChangesTool,
  gitTool,
  saveQuizTool,
  saveFlashcardsTool,
  reworkFlashcardTool,
  addFlashcardsTool,
  createPodcastTool,
  renderExplorerTool,
  readExplorerTool,
  pinAsideTool,
  recordRecallTool,
  recordWarmupTool,
  saveKeyTermsTool,
  recordTermResultsTool,
  setReadingPlanTool,
  bookTocTool,
  listAnnotationsTool,
  listStudyLogTool,
  logStudyTool,
  listReviewHistoryTool,
  editFileTool,
  writeFileTool,
]
