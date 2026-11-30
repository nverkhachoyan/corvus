import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listThreads } from '../chat/threads.ts'
import type { ChatEvent } from '../providers/index.ts'
import type { ChatProvider, Detection } from '../providers/types.ts'
import { openMemoryDb } from '../store/index.ts'
import { citedPaths, judge, loadEvalSet, runEvalSet } from './run.ts'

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
  it('loads and validates the yaml format', () => {
    const dir = mkdtempSync(join(tmpdir(), 'corvus-evals-'))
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
