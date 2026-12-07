import { PODCAST_CUES, parseTurnText } from '@corvus/shared/podcast-markup'
import type { PodcastStatus, PodcastSummaryDto, PodcastVoice } from '@corvus/shared/podcasts'
import { formatShortAge } from '../../lib/time.ts'

export type VoicePreset = {
  id: string
  label: string
  voices: [PodcastVoice, PodcastVoice]
}

export const VOICE_PRESETS: readonly [VoicePreset, ...VoicePreset[]] = [
  { id: 'easygoing', label: 'Easygoing', voices: ['Callirrhoe', 'Umbriel'] },
  { id: 'breezy', label: 'Breezy', voices: ['Aoede', 'Zubenelgenubi'] },
  { id: 'warm', label: 'Warm', voices: ['Sulafat', 'Achird'] },
  { id: 'upbeat', label: 'Upbeat', voices: ['Kore', 'Puck'] },
]

export const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const

export function isPodcastRunning(status: PodcastStatus): boolean {
  return (
    status === 'queued' ||
    status === 'scripting' ||
    status === 'synthesizing' ||
    status === 'stitching'
  )
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '0:00'
  }
  const total = Math.floor(seconds)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function describePodcastRow(podcast: PodcastSummaryDto): string {
  if (podcast.status === 'queued') return 'Queued'
  if (podcast.status === 'scripting') return 'Writing script…'
  if (podcast.status === 'synthesizing') {
    return podcast.progressTotal > 0
      ? `Synthesizing ${podcast.progressDone}/${podcast.progressTotal}`
      : 'Synthesizing…'
  }
  if (podcast.status === 'stitching') return 'Stitching audio…'
  if (podcast.status === 'failed') return 'Failed'
  if (podcast.status === 'cancelled') return 'Cancelled'
  const dur = podcast.durationSec !== null ? `${formatDuration(podcast.durationSec)} · ` : ''
  return `${dur}${formatShortAge(podcast.createdAt)}`
}

export function nextPlaybackRate(current: number): number {
  const idx = PLAYBACK_RATES.indexOf(current as (typeof PLAYBACK_RATES)[number])
  return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1
}

export function progressFraction(
  podcast: Pick<PodcastSummaryDto, 'status' | 'progressDone' | 'progressTotal'>,
): number {
  if (podcast.status === 'queued') return 0.05
  if (podcast.status === 'scripting') return 0.18
  if (podcast.status === 'synthesizing') {
    if (podcast.progressTotal <= 0) return 0.35
    return 0.25 + 0.65 * Math.min(1, podcast.progressDone / podcast.progressTotal)
  }
  if (podcast.status === 'stitching') return 0.94
  if (podcast.status === 'ready') return 1
  return 0
}

export type TranscriptSpan = { text: string; quiet: boolean }

/** A turn as the transcript shows it: speech, with laughs and the other host's asides set quietly. */
export function transcriptSpans(text: string): TranscriptSpan[] {
  const spans: TranscriptSpan[] = []
  for (const segment of parseTurnText(text)) {
    if (segment.type === 'speech') {
      const last = spans.at(-1)
      if (last && !last.quiet) last.text += ` ${segment.text}`
      else spans.push({ text: segment.text, quiet: false })
      continue
    }
    const label = segment.type === 'cue' ? PODCAST_CUES[segment.cue] : segment.text
    if (label) spans.push({ text: `(${label})`, quiet: true })
  }
  return spans
}
