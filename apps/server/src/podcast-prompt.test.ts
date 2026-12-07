import { PODCAST_CUES } from '@corvus/shared/podcast-markup'
import type { PodcastOptions, PodcastScript } from '@corvus/shared/podcasts'
import { describe, expect, it } from 'vitest'
import {
  buildPerformanceSystemPrompt,
  buildPerformanceUserPrompt,
  buildScriptSystemPrompt,
  buildScriptUserPrompt,
} from './podcast-prompt.ts'

const OPTIONS: PodcastOptions = {
  length: 'standard',
  speakers: [
    { speaker: 'Host1', name: 'Alex', voice: 'Callirrhoe' },
    { speaker: 'Host2', name: 'Sam', voice: 'Umbriel' },
  ],
}

describe('podcast-prompt', () => {
  it('builds the draft system prompt with speaker names, length guidance, and workspace digest', () => {
    const shortPrompt = buildScriptSystemPrompt(
      { ...OPTIONS, length: 'short' },
      '<digest>D</digest>',
    )
    expect(shortPrompt).toContain('- Host1 (Alex)')
    expect(shortPrompt).toContain('- Host2 (Sam)')
    expect(shortPrompt).toContain('650 to 850 words')
    expect(shortPrompt).toContain('Reply with ONE valid JSON object')
    expect(shortPrompt.endsWith('<digest>D</digest>')).toBe(true)

    const deepPrompt = buildScriptSystemPrompt({ ...OPTIONS, length: 'deep' }, 'DIGEST')
    expect(deepPrompt).toContain('2,200 to 2,700 words')
  })

  it('builds the draft user prompt from scope fields and omits duplicate focus', () => {
    expect(buildScriptUserPrompt({}, OPTIONS)).toBe(
      [
        'Create a two-host podcast script from this notebook.',
        'Read the relevant material first, then respond with the JSON script only.',
      ].join('\n'),
    )

    const full = buildScriptUserPrompt(
      { refs: ['book:ch06/01.md', 'notes:a.md'], changesSince: 'HEAD~3', query: 'inodes' },
      { ...OPTIONS, focus: '  focus on indirect blocks  ' },
    )
    expect(full).toContain('Focus on these refs/sources: book:ch06/01.md, notes:a.md.')
    expect(full).toContain('Cover work and commits since HEAD~3.')
    expect(full).toContain('Topic: inodes.')
    expect(full).toContain('Listener instructions: focus on indirect blocks.')

    const duplicateFocus = buildScriptUserPrompt(
      { query: 'inodes' },
      { ...OPTIONS, focus: ' inodes ' },
    )
    expect(duplicateFocus).toContain('Topic: inodes.')
    expect(duplicateFocus).not.toContain('Listener instructions:')
  })

  it('builds the performance system prompt with host names, all markup cues, and length guidance', () => {
    const prompt = buildPerformanceSystemPrompt(OPTIONS)
    expect(prompt).toContain('- Host1 (Alex)')
    expect(prompt).toContain('- Host2 (Sam)')
    expect(prompt).toContain('(Host1 is Alex, Host2 is Sam.')
    expect(prompt).toContain('1,300 to 1,600 words')
    for (const cue of Object.keys(PODCAST_CUES)) {
      expect(prompt).toContain(`<${cue}>`)
    }
  })

  it('serializes the draft script for the performance pass with chapter titles on opening turns', () => {
    const draft: PodcastScript = {
      title: 'Sparse Files',
      summary: 'How holes work.',
      chapters: [
        { title: 'Opening', turnIndex: 0 },
        { title: 'Holes', turnIndex: 2 },
      ],
      turns: [
        { speaker: 'Host1', text: 'First turn.', citations: ['book:ch06.md#L1-2'] },
        { speaker: 'Host2', text: 'Second turn.' },
        { speaker: 'Host1', text: 'Third turn.' },
      ],
    }

    const prompt = buildPerformanceUserPrompt(draft)
    expect(
      prompt.startsWith('Here is the draft. Rewrite it and reply with the JSON only.\n\n'),
    ).toBe(true)
    const json = JSON.parse(prompt.split('\n\n')[1] ?? '') as {
      title: string
      summary: string
      turns: { speaker: string; chapter?: string; text: string; citations?: string[] }[]
    }
    expect(json).toEqual({
      title: 'Sparse Files',
      summary: 'How holes work.',
      turns: [
        {
          speaker: 'Host1',
          chapter: 'Opening',
          text: 'First turn.',
          citations: ['book:ch06.md#L1-2'],
        },
        { speaker: 'Host2', text: 'Second turn.' },
        { speaker: 'Host1', chapter: 'Holes', text: 'Third turn.' },
      ],
    })
  })
})
