import { readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parse } from 'yaml'
import { createThread, deleteThread } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import type { ChatEvent, ChatProvider } from '../providers/index.ts'
import { getSource } from '../registry.ts'

export type EvalQuestion = { id: string; q: string; cites: string[]; tool?: string; note?: string }
export type EvalSet = { source: string; questions: EvalQuestion[] }

export type EvalResult = {
  id: string
  verdict: 'pass' | 'fail' | 'judge' | 'error'
  cited: string[]
  toolsUsed: string[]
  missing: string[]
  durationMs: number
  /** The chat the question ran in, or null once it has been deleted. */
  threadId: string | null
  answer: string
  error?: string
}

export function loadEvalSet(path: string): EvalSet {
  const raw: unknown = parse(readFileSync(path, 'utf8'))
  if (typeof raw !== 'object' || raw === null || !('source' in raw) || !('questions' in raw)) {
    throw new Error(`${path}: expected { source, questions }`)
  }
  const { source, questions } = raw
  if (typeof source !== 'string' || !Array.isArray(questions)) {
    throw new Error(`${path}: source must be a string and questions a list`)
  }
  return { source, questions: questions.map((q: unknown, i) => toQuestion(q, `${path}#${i}`)) }
}

function toQuestion(value: unknown, where: string): EvalQuestion {
  if (typeof value !== 'object' || value === null) throw new Error(`${where}: not an object`)
  const get = (key: string): unknown => (key in value ? Reflect.get(value, key) : undefined)
  const id = get('id')
  const q = get('q')
  const cites = get('cites') ?? []
  const tool = get('tool')
  const note = get('note')
  if (typeof id !== 'string' || typeof q !== 'string')
    throw new Error(`${where}: id and q required`)
  if (!Array.isArray(cites) || !cites.every((c) => typeof c === 'string')) {
    throw new Error(`${where}: cites must be a list of strings`)
  }
  return {
    id,
    q,
    cites,
    ...(typeof tool === 'string' ? { tool } : {}),
    ...(typeof note === 'string' ? { note } : {}),
  }
}

/** Paths of `sourceId:path` refs in text, e.g. `sysprog:exercises/README.md#L1-9`. */
export function citedPaths(text: string, sourceId: string): string[] {
  const escaped = sourceId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${escaped}:([^\\s#\`'")\\]>,]+)`, 'g')
  const paths = new Set<string>()
  for (const match of text.matchAll(pattern)) {
    const path = match[1]?.replace(/[.:;]+$/, '')
    if (path) paths.add(path)
  }
  return [...paths]
}

/**
 * Judges one answer. A question passes when the answer cites at least one expected path and,
 * if a tool is named, used it. Questions with no expected cites need a human judgment.
 */
export function judge(
  question: EvalQuestion,
  answer: string,
  events: ChatEvent[],
  sourceId: string,
): Pick<EvalResult, 'verdict' | 'cited' | 'toolsUsed' | 'missing'> {
  const cited = citedPaths(answer, sourceId)
  const toolsUsed = [...new Set(events.flatMap((e) => (e.type === 'tool_call' ? [e.name] : [])))]
  const missing: string[] = []
  if (
    question.cites.length > 0 &&
    !cited.some((p) => question.cites.some((g) => matchesGlob(p, g)))
  ) {
    missing.push(`a citation of ${question.cites.join(' or ')}`)
  }
  if (question.tool && !toolsUsed.includes(question.tool)) missing.push(`a ${question.tool} call`)
  const verdict = question.cites.length === 0 ? 'judge' : missing.length === 0 ? 'pass' : 'fail'
  return { verdict, cited, toolsUsed, missing }
}

export async function runEvalSet(
  db: DatabaseSync,
  provider: ChatProvider,
  set: EvalSet,
  opts: {
    /** Where to ask when the set's source isn't registered; otherwise the source's notebook. */
    notebookId?: string
    only?: string[]
    /** Keep each question's chat; by default it is deleted once judged (the report has the answer). */
    keepThreads?: boolean
    onResult?: (r: EvalResult) => void
  } = {},
): Promise<EvalResult[]> {
  // Questions are asked in the notebook that holds the set's source (ADR-0010).
  const notebookId = getSource(db, set.source)?.notebookId ?? opts.notebookId
  if (!notebookId) throw new Error(`Unknown source: ${set.source}`)
  const results: EvalResult[] = []
  for (const question of set.questions) {
    if (opts.only && !opts.only.includes(question.id)) continue
    const thread = createThread(db, {
      notebookId,
      title: `eval: ${question.id}`,
      provider: provider.id,
    })
    const started = Date.now()
    let result: EvalResult
    try {
      const turn = await runChatTurn(db, provider, thread.id, question.q)
      const judged = judge(question, turn.text, turn.events, set.source)
      result = {
        id: question.id,
        ...judged,
        ...(turn.status === 'completed'
          ? {}
          : { verdict: 'error', error: turn.error ?? turn.status }),
        durationMs: Date.now() - started,
        threadId: thread.id,
        answer: turn.text,
      }
    } catch (err) {
      result = {
        id: question.id,
        verdict: 'error',
        cited: [],
        toolsUsed: [],
        missing: [],
        durationMs: Date.now() - started,
        threadId: thread.id,
        answer: '',
        error: err instanceof Error ? err.message : String(err),
      }
    }
    if (!opts.keepThreads) {
      deleteThread(db, thread.id)
      result = { ...result, threadId: null }
    }
    results.push(result)
    opts.onResult?.(result)
  }
  return results
}

export function formatReport(set: EvalSet, results: EvalResult[], providerLabel: string): string {
  const passed = results.filter((r) => r.verdict === 'pass').length
  const graded = results.filter((r) => r.verdict === 'pass' || r.verdict === 'fail').length
  const lines = [
    `Provider: ${providerLabel}. Source: \`${set.source}\`.`,
    '',
    `**${passed} of ${graded}** graded questions passed; ${results.filter((r) => r.verdict === 'judge').length} need a human judgment; ${results.filter((r) => r.verdict === 'error').length} errored.`,
    '',
    '| Question | Verdict | Tools | Cited | Missing | Time |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const r of results) {
    const cited = r.cited.length > 0 ? r.cited.join(', ') : '—'
    const missing = r.error ?? (r.missing.join('; ') || '—')
    lines.push(
      `| ${r.id} | ${r.verdict} | ${r.toolsUsed.join(', ') || '—'} | ${cited} | ${missing} | ${(r.durationMs / 1000).toFixed(0)}s |`,
    )
  }
  lines.push('', '## Answers', '')
  for (const r of results) {
    lines.push(`### ${r.id} (${r.verdict})`, '', r.answer.trim() || `_(no answer: ${r.error})_`, '')
  }
  return lines.join('\n')
}
