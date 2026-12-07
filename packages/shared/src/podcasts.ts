import type { ArtifactScope, ProvenanceDto } from './artifacts.ts'

export type PodcastCapabilityDto = {
  available: boolean
  reason: string | null
}

export const PODCAST_STATUSES = [
  'queued',
  'scripting',
  'synthesizing',
  'stitching',
  'ready',
  'failed',
  'cancelled',
] as const
export type PodcastStatus = (typeof PODCAST_STATUSES)[number]

export const PODCAST_LENGTHS = ['short', 'standard', 'deep'] as const
export type PodcastLength = (typeof PODCAST_LENGTHS)[number]

export const PODCAST_VOICES = [
  'Callirrhoe',
  'Umbriel',
  'Aoede',
  'Zubenelgenubi',
  'Sulafat',
  'Achird',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
] as const
export type PodcastVoice = (typeof PODCAST_VOICES)[number]

export type PodcastSpeakerConfig = {
  speaker: 'Host1' | 'Host2'
  name: string
  voice: PodcastVoice
}

export type PodcastOptions = {
  length: PodcastLength
  focus?: string
  speakers: [PodcastSpeakerConfig, PodcastSpeakerConfig]
}

export type PodcastTurn = {
  speaker: 'Host1' | 'Host2'
  text: string
  citations?: string[]
}

export type PodcastChapter = {
  title: string
  turnIndex: number
  startSec?: number
}

export type PodcastScript = {
  title: string
  summary: string
  chapters: PodcastChapter[]
  turns: PodcastTurn[]
}

export type PodcastSummaryDto = {
  id: string
  notebookId: string
  threadId: string | null
  title: string
  status: PodcastStatus
  stageDetail: string | null
  progressDone: number
  progressTotal: number
  scope: ArtifactScope
  options: PodcastOptions
  durationSec: number | null
  bytes: number | null
  model: string | null
  ttsModel: string | null
  error: string | null
  files: number
  staleFiles: number
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export type PodcastDto = PodcastSummaryDto & {
  script: PodcastScript | null
  provenance: ProvenanceDto[]
  audioUrl: string | null
}

export type CreatePodcastRequest = {
  title?: string
  scope: ArtifactScope
  length?: PodcastLength
  focus?: string
  voices?: [PodcastVoice, PodcastVoice]
  threadId?: string | null
}

export type RetryPodcastRequest = {
  regenerateScript?: boolean
}
