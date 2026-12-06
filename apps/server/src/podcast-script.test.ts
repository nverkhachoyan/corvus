import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { chunkScriptTurns, generatePodcastScript, parsePodcastScript } from './podcast-script.ts'
import { DEFAULT_SPEAKERS } from './podcasts.ts'
import type { ChatProvider, TurnInput } from './providers/types.ts'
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

  it('splits turns into bounded chunks and respects chapter boundaries', () => {
    const turns = Array.from({ length: 12 }, (_, i) => ({
      speaker: (i % 2 === 0 ? 'Host1' : 'Host2') as 'Host1' | 'Host2',
      text: `Turn ${i} `.padEnd(150, 'a'),
    }))
    const chunks = chunkScriptTurns(turns, [{ turnIndex: 4 }], 8, 1200)
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0]?.endTurn).toBe(4)
    expect(chunks.flatMap((c) => c.turns)).toHaveLength(12)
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
