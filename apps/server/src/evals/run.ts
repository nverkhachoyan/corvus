import { readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import {
  EXERCISE_STATUSES,
  MISCONCEPTION_STATUSES,
  STUDY_LOG_KINDS,
  type StudyLogKind,
  type StudyLogStatus,
} from '@corvus/shared/study-log'
import { parse } from 'yaml'
import { z } from 'zod'
import { createThread, deleteThread } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { getSource } from '../registry.ts'
import { listStudyLog } from '../study-log.ts'

export type EvalTurn = { q: string; tool?: string; notTool?: string; newThread?: boolean }
export type StudyLogCheck = { kind?: StudyLogKind; status?: StudyLogStatus; count: number }
export type EvalQuestion = {
  id: string
  q: string
  cites: string[]
  tool?: string
  notTool?: string
  /** Turns after `q`, in the same chat unless one starts a new thread. */
  turns?: EvalTurn[]
  /** Rows the notebook's study log must hold afterwards; the log starts empty. */
  studyLog?: StudyLogCheck[]
  note?: string
}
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

const turnSchema = z
  .object({
    q: z.string(),
    tool: z.string().optional(),
    notTool: z.string().optional(),
    newThread: z.boolean().optional(),
  })
  .strict()
const studyLogCheckSchema = z
  .object({
    kind: z.enum(STUDY_LOG_KINDS).optional(),
    status: z.enum([...MISCONCEPTION_STATUSES, ...EXERCISE_STATUSES]).optional(),
    count: z.number().int().min(0),
  })
  .strict()
const questionSchema = z
  .object({
    id: z.string({ error: 'id and q required' }),
    q: z.string({ error: 'id and q required' }),
    cites: z.array(z.string(), { error: 'cites must be a list of strings' }).default([]),
    tool: z.string().optional(),
    notTool: z.string().optional(),
    turns: z.array(turnSchema).optional(),
    studyLog: z.array(studyLogCheckSchema).optional(),
    note: z.string().optional(),
  })
  .strict()

function toQuestion(value: unknown, where: string): EvalQuestion {
  const parsed = questionSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(`${where}: ${issue?.message ?? 'invalid question'}`)
  }
  return parsed.data
}

/** Whether a question writes to the study log, and so must run on an isolated copy. */
export function touchesStudyLog(question: EvalQuestion): boolean {
  return question.studyLog !== undefined
}

/** Copies the database into `dir` as corvus.db, so a run can write without touching the real one. */
export function copyDatabase(db: DatabaseSync, dir: string): string {
  const path = join(dir, 'corvus.db')
  db.exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`)
  return path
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
  const toolsUsed = toolNames(events)
  const missing: string[] = []
  if (
    question.cites.length > 0 &&
    !cited.some((p) => question.cites.some((g) => matchesGlob(p, g)))
  ) {
    missing.push(`a citation of ${question.cites.join(' or ')}`)
  }
  if (question.tool && !usedTool(toolsUsed, question.tool)) missing.push(`a ${question.tool} call`)
  if (question.notTool && usedTool(toolsUsed, question.notTool)) {
    missing.push(`no ${question.notTool} call`)
  }
  const graded =
    question.cites.length > 0 ||
    question.notTool !== undefined ||
    question.studyLog !== undefined ||
    (question.turns?.length ?? 0) > 0
  const verdict = !graded ? 'judge' : missing.length === 0 ? 'pass' : 'fail'
  return { verdict, cited, toolsUsed, missing }
}

function usedTool(toolsUsed: readonly string[], tool: string): boolean {
  return toolsUsed.some((name) => name === tool || name.endsWith(`__${tool}`))
}

function toolNames(events: readonly ChatEvent[]): string[] {
  return [...new Set(events.flatMap((e) => (e.type === 'tool_call' ? [e.name] : [])))]
}

/** What a turn's own tool, notTool expectations miss. */
export function turnMisses(turn: EvalTurn, events: readonly ChatEvent[], index: number): string[] {
  const used = toolNames(events)
  const missing: string[] = []
  if (turn.tool && !usedTool(used, turn.tool)) missing.push(`turn ${index}: a ${turn.tool} call`)
  if (turn.notTool && usedTool(used, turn.notTool)) {
    missing.push(`turn ${index}: no ${turn.notTool} call`)
  }
  return missing
}

/** What the notebook's study log misses of the expected rows. */
export function studyLogMisses(
  db: DatabaseSync,
  notebookId: string,
  checks: readonly StudyLogCheck[],
): string[] {
  return checks.flatMap((check) => {
    const found = listStudyLog(db, notebookId, { kind: check.kind, status: check.status }).length
    if (found === check.count) return []
    const what = [check.status, check.kind ?? 'entry'].filter(Boolean).join(' ')
    return [`${check.count} ${what} row(s) in the study log (found ${found})`]
  })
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
    /** The db is a disposable copy, so questions may write to the study log. */
    isolated?: boolean
    onResult?: (r: EvalResult) => void
  } = {},
): Promise<EvalResult[]> {
  // Questions are asked in the notebook that holds the set's source.
  const notebookId = getSource(db, set.source)?.notebookId ?? opts.notebookId
  if (!notebookId) throw new Error(`Unknown source: ${set.source}`)
  const results: EvalResult[] = []
  for (const question of set.questions) {
    if (opts.only && !opts.only.includes(question.id)) continue
    const started = Date.now()
    if (touchesStudyLog(question) && !opts.isolated) {
      const result: EvalResult = {
        ...emptyResult(question.id, started),
        error: 'writes to the study log, so it only runs on an isolated copy of the database',
      }
      results.push(result)
      opts.onResult?.(result)
      continue
    }
    if (touchesStudyLog(question)) {
      db.prepare('DELETE FROM study_log WHERE notebook_id = ?').run(notebookId)
    }
    const threads: string[] = []
    let result: EvalResult
    try {
      const turns: EvalTurn[] = [{ q: question.q }, ...(question.turns ?? [])]
      const events: ChatEvent[][] = []
      const answers: string[] = []
      const turnMissing: string[] = []
      let failure: string | null = null
      for (const [i, turn] of turns.entries()) {
        if (threads.length === 0 || turn.newThread) {
          const title = `eval: ${question.id}${threads.length > 0 ? ` (${threads.length + 1})` : ''}`
          threads.push(createThread(db, { notebookId, title, provider: provider.id }).id)
        }
        const threadId = threads.at(-1) ?? ''
        const done = await runChatTurn(db, provider, threadId, turn.q)
        events.push(done.events)
        answers.push(done.text)
        if (i > 0) turnMissing.push(...turnMisses(turn, done.events, i + 1))
        if (done.status !== 'completed') {
          failure = done.error ?? done.status
          break
        }
      }
      // The question's own expectations grade its first turn; later turns carry their own.
      const judged = judge(question, answers[0] ?? '', events[0] ?? [], set.source)
      const answer = answers.join('\n\n---\n\n')
      const missing = [
        ...judged.missing,
        ...turnMissing,
        ...(question.studyLog ? studyLogMisses(db, notebookId, question.studyLog) : []),
      ]
      result = {
        id: question.id,
        ...judged,
        toolsUsed: toolNames(events.flat()),
        missing,
        verdict: failure
          ? 'error'
          : judged.verdict === 'judge'
            ? 'judge'
            : missing.length
              ? 'fail'
              : 'pass',
        ...(failure ? { error: failure } : {}),
        durationMs: Date.now() - started,
        threadId: threads[0] ?? null,
        answer,
      }
    } catch (err) {
      result = {
        ...emptyResult(question.id, started),
        threadId: threads[0] ?? null,
        error: err instanceof Error ? err.message : String(err),
      }
    }
    if (!opts.keepThreads) {
      for (const id of threads) deleteThread(db, id)
      result = { ...result, threadId: null }
    }
    results.push(result)
    opts.onResult?.(result)
  }
  return results
}

function emptyResult(id: string, started: number): EvalResult {
  return {
    id,
    verdict: 'error',
    cited: [],
    toolsUsed: [],
    missing: [],
    durationMs: Date.now() - started,
    threadId: null,
    answer: '',
  }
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
