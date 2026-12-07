import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatProvider, TurnInput } from '@corvus/provider-core/types'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  acceptPerformance,
  chunkScriptTurns,
  generatePodcastScript,
  parsePodcastScript,
} from './podcast-script.ts'
import { DEFAULT_SPEAKERS } from './podcasts.ts'
import { addSource } from './registry.ts'
import { openMemoryDb } from './store/index.ts'

describe('parsePodcastScript & chunkScriptTurns', () => {
  it('parses fenced JSON scripts and filters out-of-range chapters', () => {
    const raw = `Here is the script:
\`\`\`json
{
  "title": "  Inodes Deep Dive  ",
  "summary": "  How Unix inodes map blocks.  ",
  "chapters": [
    { "title": "Intro", "turnIndex": 0 },
    { "title": "Bogus", "turnIndex": 99 }
  ],
  "turns": [
    { "speaker": "Host1", "text": "  Welcome back!  ", "citations": ["notes:ch6.md#L1-2"] },
    { "speaker": "Host2", "text": "Glad to be here." }
  ]
}
\`\`\``
    const parsed = parsePodcastScript(raw)
    expect(parsed.title).toBe('Inodes Deep Dive')
    expect(parsed.chapters).toEqual([{ title: 'Intro', turnIndex: 0 }])
    expect(parsed.turns[0]?.text).toBe('Welcome back!')
  })

  it('takes chapters from their first turn and drops turns that were only stage directions', () => {
    const parsed = parsePodcastScript(
      JSON.stringify({
        title: 'T',
        summary: 'S',
        turns: [
          { speaker: 'Host1', chapter: 'Cold open', text: '(laughs) Okay, so.' },
          { speaker: 'Host2', chapter: 'Holes', text: '[music fades in]' },
          { speaker: 'Host2', chapter: null, text: "It's **sparse**." },
        ],
      }),
    )
    expect(parsed.turns.map((t) => t.text)).toEqual(['<laugh> Okay, so.', "It's sparse."])
    expect(parsed.chapters).toEqual([
      { title: 'Cold open', turnIndex: 0 },
      { title: 'Holes', turnIndex: 1 },
    ])
  })

  it('splits turns into bounded chunks and respects chapter boundaries', () => {
    const turns = Array.from({ length: 12 }, (_, i) => ({
      speaker: (i % 2 === 0 ? 'Host1' : 'Host2') as 'Host1' | 'Host2',
      text: `Turn ${i} `.padEnd(150, 'a'),
    }))
    const chunks = chunkScriptTurns(turns, [{ turnIndex: 4 }], 1200, 400)
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0]?.endTurn).toBe(4)
    expect(chunks.flatMap((c) => c.turns)).toHaveLength(12)
  })

  it('never starts a chunk on a quick reaction', () => {
    const long = 'a'.repeat(150)
    const turns = [long, long, long, 'Wait, really?', 'Yep.', long].map((text, i) => ({
      speaker: (i % 2 === 0 ? 'Host1' : 'Host2') as 'Host1' | 'Host2',
      text,
    }))
    const chunks = chunkScriptTurns(turns, [], 510)
    expect(chunks.map((c) => [c.startTurn, c.endTurn])).toEqual([
      [0, 2],
      [2, 6],
    ])
  })
})

describe('acceptPerformance', () => {
  const draft = {
    title: 'Holes',
    summary: 'Sparse files.',
    chapters: [{ title: 'Open', turnIndex: 0 }],
    turns: [
      { speaker: 'Host1' as const, text: 'Why does du disagree with ls?', citations: ['a:b#L1-2'] },
      { speaker: 'Host2' as const, text: 'Because the file has a hole in it.' },
    ],
  }

  it("takes the rewrite but keeps the draft's title and refs", () => {
    const accepted = acceptPerformance(draft, {
      ...draft,
      title: 'Something catchier',
      turns: [
        {
          speaker: 'Host1',
          text: 'Okay, why does du, um... why does it disagree with ls?',
          citations: ['a:b#L1-2', 'made:up#L1-1'],
        },
        { speaker: 'Host2', text: "<chuckle> 'Cause the file's got a hole in it." },
      ],
    })
    expect(accepted?.title).toBe('Holes')
    expect(accepted?.turns[0]?.citations).toEqual(['a:b#L1-2'])
    expect(accepted?.turns[1]?.text).toContain('<chuckle>')
  })

  it('rejects a rewrite that lost the content, chapters or citations', () => {
    const [first, second] = draft.turns
    if (!first || !second) throw new Error('draft has two turns')
    expect(acceptPerformance(draft, { ...draft, turns: [{ ...first, text: 'Holes.' }] })).toBeNull()
    expect(acceptPerformance(draft, { ...draft, chapters: [] })).toBeNull()
    expect(
      acceptPerformance(draft, {
        ...draft,
        turns: [{ speaker: first.speaker, text: first.text }, second],
      }),
    ).toBeNull()
  })
})

describe('generatePodcastScript', () => {
  it('runs provider in read-only MCP mode, validates citations, and drops bad refs', async () => {
    const db = openMemoryDb()
    const folder = await tempDir('corvus-podcast-script-')
    await writeFile(join(folder, 'notes.md'), 'line 1\nline 2\nline 3\n')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folder })

    const captured: TurnInput[] = []
    const provider: ChatProvider = {
      id: 'fake',
      label: 'Fake',
      listModels: async () => [],
      detect: async () => ({ available: true, detail: 'ok' }),
      async *turn(input) {
        captured.push(input)
        yield { type: 'model', model: 'fake-model-1' }
        yield {
          type: 'text',
          text: JSON.stringify({
            title: 'Notes Overview',
            summary: 'Quick tour of notes.',
            chapters: [{ title: 'Opening', turnIndex: 0 }],
            turns: [
              {
                speaker: 'Host1',
                text: 'Let us look at the first two lines.',
                citations: ['notes:notes.md#L1-2', 'notes:missing.md#L1-1'],
              },
              {
                speaker: 'Host2',
                text: 'Everything in notes line three wraps it up.',
              },
            ],
          }),
        }
        yield { type: 'done', status: 'completed' }
      },
    }

    const res = await generatePodcastScript({
      db,
      notebookId: 'default',
      scope: { refs: ['notes:notes.md'] },
      options: { length: 'short', speakers: DEFAULT_SPEAKERS },
      provider,
    })

    // The draft, then the rewrite.
    expect(captured).toHaveLength(2)
    expect(captured[1]?.prompt).toContain('Let us look at the first two lines.')
    expect(captured[0]?.mcpEnv).toEqual({
      CORVUS_NOTEBOOK_ID: 'default',
      CORVUS_MCP_READONLY: '1',
    })
    expect(res.model).toBe('fake-model-1')
    expect(res.script.turns[0]?.citations).toEqual(['notes:notes.md#L1-2'])
    expect(res.provenance).toHaveLength(1)
    expect(res.provenance[0]?.path).toBe('notes.md')
    db.close()
  })
})
