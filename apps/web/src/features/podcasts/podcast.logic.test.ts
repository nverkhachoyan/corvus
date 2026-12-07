import type { PodcastSummaryDto } from '@corvus/shared/podcasts'
import { describe, expect, it } from 'vitest'
import {
  describePodcastRow,
  formatDuration,
  isPodcastRunning,
  nextPlaybackRate,
  progressFraction,
  transcriptSpans,
} from './podcast.logic.ts'

function summary(overrides: Partial<PodcastSummaryDto> = {}): PodcastSummaryDto {
  return {
    id: 'p1',
    notebookId: 'default',
    threadId: null,
    title: 'Episode 1',
    status: 'ready',
    stageDetail: null,
    progressDone: 0,
    progressTotal: 0,
    scope: {},
    options: {
      length: 'standard',
      speakers: [
        { speaker: 'Host1', name: 'Alex', voice: 'Kore' },
        { speaker: 'Host2', name: 'Sam', voice: 'Puck' },
      ],
    },
    durationSec: 125,
    bytes: 1024,
    model: 'sonnet',
    ttsModel: 'gemini-2.5-flash-preview-tts',
    error: null,
    files: 1,
    staleFiles: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('podcast.logic', () => {
  it('formats durations across seconds, minutes, and hours', () => {
    expect(formatDuration(null)).toBe('0:00')
    expect(formatDuration(5)).toBe('0:05')
    expect(formatDuration(125.9)).toBe('2:05')
    expect(formatDuration(3665)).toBe('1:01:05')
  })

  it('describes active and completed podcast rows', () => {
    expect(isPodcastRunning('queued')).toBe(true)
    expect(isPodcastRunning('synthesizing')).toBe(true)
    expect(isPodcastRunning('ready')).toBe(false)
    expect(describePodcastRow(summary({ status: 'scripting' }))).toBe('Writing script…')
    expect(
      describePodcastRow(summary({ status: 'synthesizing', progressDone: 2, progressTotal: 5 })),
    ).toBe('Synthesizing 2/5')
    expect(describePodcastRow(summary())).toContain('2:05 · ')
  })

  it('cycles playback rates and computes progress fraction', () => {
    expect(nextPlaybackRate(1)).toBe(1.25)
    expect(nextPlaybackRate(2)).toBe(1)
    expect(progressFraction(summary({ status: 'queued' }))).toBeLessThan(
      progressFraction(summary({ status: 'scripting' })),
    )
    expect(
      progressFraction(summary({ status: 'synthesizing', progressDone: 2, progressTotal: 4 })),
    ).toBeGreaterThan(0.5)
  })

  it('shows laughs and asides quietly and hides pauses in the transcript', () => {
    expect(transcriptSpans('Plain old line.')).toEqual([{ text: 'Plain old line.', quiet: false }])
    expect(
      transcriptSpans('<laugh> So it just <short pause> vanishes |no way| and du says eight K.'),
    ).toEqual([
      { text: '(laughs)', quiet: true },
      { text: 'So it just vanishes', quiet: false },
      { text: '(no way)', quiet: true },
      { text: 'and du says eight K.', quiet: false },
    ])
  })
})
