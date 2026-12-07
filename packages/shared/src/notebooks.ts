import type { ModelChoice, ResolvedModel } from './models.ts'
import type { PodcastCapabilityDto } from './podcasts.ts'
import type { ProviderDto } from './providers.ts'
import type { SourceDto } from './sources.ts'

export type NotebookDto = {
  id: string
  name: string
  createdAt: string
  sources: number
  chats: number
  artifacts: number
  updatedAt: string
  defaultModel: ModelChoice | null
  coverUrl: string | null
}

export const MAX_COVER_BYTES = 5 * 1024 * 1024

export type NotebookOverviewDto = {
  text: string | null
  writing: boolean
  stale: boolean
  available: boolean
  createdAt: string | null
}

export type PickUpRowDto =
  | {
      kind: 'continue'
      label: string
      detail: string | null
      bookId: string
      chapter: string
      section: string | null
      block: string | null
      progress: number
    }
  | {
      kind: 'tagged'
      label: string
      detail: string | null
      tag: string
      count: number
      bookId: string
    }
  | {
      kind: 'repo'
      label: string
      detail: string | null
      sourceId: string
      uncommitted: number
      commitsThisWeek: number
    }
  | {
      kind: 'studyLog'
      label: string
      detail: string | null
      misconceptions: number
      exercises: number
    }
  | {
      kind: 'review'
      label: string
      detail: string | null
      artifactId: string
      reason: 'new' | 'due' | 'stale'
    }

export type NotebookHomeDto = {
  rows: PickUpRowDto[]
  suggestions: string[]
}

export type CreateNotebookRequest = { name: string; id?: string }

export type UpdateNotebookRequest = { name?: string; defaultModel?: ModelChoice | null }

export type StatusDto = {
  sources: SourceDto[]
  providers: ProviderDto[]
  defaultModel: ResolvedModel | null
  capabilities?: {
    podcast: PodcastCapabilityDto
  }
}

export type NotebookFileDto = {
  ref: string
  sourceId: string
  sourceKind: SourceDto['kind']
  path: string
  title: string | null
  detail: string | null
}
