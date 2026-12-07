import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider, Detection, TurnInput } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { listThreads } from '../chat/threads.ts'
import { openMemoryDb } from '../store/index.ts'
import { listStudyLog, writeStudyLog } from '../study-log.ts'
import { citedPaths, judge, loadEvalSet, runEvalSet, touchesStudyLog } from './run.ts'

describe('citedPaths', () => {
  it('extracts paths from refs in prose, code spans and lists', () => {
    const text = [
      'See `sysprog:exercises/chapter05/last-buffered/main.c#L302-349`.',
      'Also sysprog:exercises/README.md, and (sysprog:chapters/chapters/06-x.md#L1).',
      'Not other:thing.md.',
    ].join('\n')
    expect(citedPaths(text, 'sysprog')).toEqual([
      'exercises/chapter05/last-buffered/main.c',
      'exercises/README.md',
      'chapters/chapters/06-x.md',
    ])
  })
})

describe('judge', () => {
  const events: ChatEvent[] = [{ type: 'tool_call', id: '1', name: 'search', input: {} }]

  it('passes when a cited path matches a glob and the tool was used', () => {
    const q = { id: 'a', q: '?', cites: ['exercises/chapter05/**'], tool: 'search' }
    const r = judge(q, 'per sysprog:exercises/chapter05/x/main.c#L1-2', events, 'sysprog')
    expect(r.verdict).toBe('pass')
  })

  it('fails with reasons when the citation or tool is missing', () => {
    const q = { id: 'a', q: '?', cites: ['exercises/README.md'], tool: 'recent_changes' }
    const r = judge(q, 'per sysprog:other.md', events, 'sysprog')
    expect(r.verdict).toBe('fail')
    expect(r.missing).toEqual(['a citation of exercises/README.md', 'a recent_changes call'])
  })

  it('needs a human when no citations are expected', () => {
    expect(judge({ id: 'a', q: '?', cites: [] }, 'nothing', [], 'sysprog').verdict).toBe('judge')
  })
})

describe('loadEvalSet', () => {
  it('loads and validates the yaml format', async () => {
    const dir = await tempDir('corvus-evals-')
    const file = join(dir, 'set.yaml')
    writeFileSync(file, 'source: s\nquestions:\n  - id: x\n    q: hi\n    cites: [a.md]\n')
    expect(loadEvalSet(file)).toEqual({
      source: 's',
      questions: [{ id: 'x', q: 'hi', cites: ['a.md'] }],
    })
    writeFileSync(file, 'source: s\nquestions:\n  - q: missing id\n')
    expect(() => loadEvalSet(file)).toThrow(/id and q required/)
  })

  it('parses the real sysprog set', () => {
    const set = loadEvalSet(new URL('../../../../evals/sysprog.yaml', import.meta.url).pathname)
    expect(set.source).toBe('sysprog')
    expect(set.questions.length).toBeGreaterThan(5)
  })

  it('parses the study log set, whose questions all need an isolated copy', () => {
    const set = loadEvalSet(new URL('../../../../evals/study-log.yaml', import.meta.url).pathname)
    expect(set.questions.every(touchesStudyLog)).toBe(true)
  })
})

/** Answers every question with one cited line. */
const answeringProvider: ChatProvider = {
  id: 'fake',
  label: 'Fake',
  async listModels() {
    return [{ id: 'default', label: 'Default' }]
  },
  async detect(): Promise<Detection> {
    return { available: true, detail: 'fake' }
  },
  async *turn(): AsyncIterable<ChatEvent> {
    yield { type: 'text', text: 'See `sysprog:a.md#L1`.' }
    yield { type: 'done', status: 'completed' }
  },
}

describe('runEvalSet', () => {
  const set = { source: 'sysprog', questions: [{ id: 'q1', q: 'Where?', cites: ['a.md'] }] }

  it("deletes each question's chat once judged, unless asked to keep them", async () => {
    const db = openMemoryDb()
    const [result] = await runEvalSet(db, answeringProvider, set, { notebookId: 'default' })
    expect(result).toMatchObject({ verdict: 'pass', threadId: null })
    expect(listThreads(db, 'default')).toEqual([])

    const [kept] = await runEvalSet(db, answeringProvider, set, {
      notebookId: 'default',
      keepThreads: true,
    })
    expect(kept?.threadId).toEqual(expect.any(String))
    expect(listThreads(db, 'default').map((t) => t.title)).toEqual(['eval: q1'])
  })
})

function studyLogProvider(db: DatabaseSync): ChatProvider {
  const write = (id: string | undefined, status: 'open' | 'resolved') =>
    writeStudyLog(
      db,
      'default',
      [{ id, kind: 'misconception', title: 'Thinks read() fills the buffer', status }],
      {
        loadSource: () => Promise.reject(new Error('no sources')),
        threadId: null,
        requireRefs: false,
        dedupe: false,
      },
    )
  return {
    ...answeringProvider,
    async *turn({ prompt }: TurnInput): AsyncIterable<ChatEvent> {
      if (prompt.startsWith('log')) {
        await write(undefined, 'open')
        yield { type: 'tool_call', id: 'l', name: 'mcp__corvus__log_study', input: {} }
      } else if (prompt.startsWith('resolve')) {
        await write(listStudyLog(db, 'default', {})[0]?.id, 'resolved')
        yield { type: 'tool_call', id: 'l', name: 'mcp__corvus__log_study', input: {} }
      }
      yield { type: 'text', text: 'Done.' }
      yield { type: 'done', status: 'completed' }
    },
  }
}

describe('runEvalSet with the study log', () => {
  it('refuses questions that write to the study log unless the db is an isolated copy', async () => {
    const db = openMemoryDb()
    const set = {
      source: 'sysprog',
      questions: [{ id: 'w', q: 'log it', cites: [], studyLog: [{ count: 1 }] }],
    }
    const [result] = await runEvalSet(db, studyLogProvider(db), set, { notebookId: 'default' })
    expect(result).toMatchObject({ verdict: 'error', error: expect.stringMatching(/isolated/) })
    expect(listStudyLog(db, 'default', {})).toEqual([])
    expect(listThreads(db, 'default')).toEqual([])
  })

  it('runs turns across new threads and checks tools and rows', async () => {
    const db = openMemoryDb()
    const provider = studyLogProvider(db)
    const set = {
      source: 'sysprog',
      questions: [
        {
          id: 'resolve',
          q: 'log it',
          cites: [],
          tool: 'log_study',
          turns: [{ q: 'resolve it', tool: 'log_study', newThread: true }],
          studyLog: [
            { kind: 'misconception' as const, count: 1 },
            { status: 'resolved' as const, count: 1 },
          ],
        },
        {
          id: 'plain',
          q: 'explain it',
          cites: [],
          notTool: 'log_study',
          turns: [{ q: 'log it', notTool: 'log_study' }],
          studyLog: [{ count: 0 }],
        },
      ],
    }
    const results = await runEvalSet(db, provider, set, { notebookId: 'default', isolated: true })
    expect(results[0]).toMatchObject({ verdict: 'pass', missing: [] })
    expect(results[1]).toMatchObject({
      verdict: 'fail',
      missing: ['turn 2: no log_study call', '0 entry row(s) in the study log (found 1)'],
    })
    expect(listThreads(db, 'default')).toEqual([])

    const kept = await runEvalSet(db, provider, set, {
      notebookId: 'default',
      isolated: true,
      keepThreads: true,
      only: ['resolve'],
    })
    expect(kept[0]?.verdict).toBe('pass')
    expect(
      listThreads(db, 'default')
        .map((t) => t.title)
        .sort(),
    ).toEqual(['eval: resolve', 'eval: resolve (2)'])
  })
})
