import type { ModelChoice, ResolvedModel } from './models.ts'

export type SettingsDto = {
  defaultModel: ModelChoice | null
  resolved: ResolvedModel | null
  /** Overviews, podcast scripts and book fixes; null uses the chat default. */
  backgroundModel: ModelChoice | null
  showThinking: boolean
}

export type UpdateSettingsRequest = {
  defaultModel?: ModelChoice | null
  backgroundModel?: ModelChoice | null
  showThinking?: boolean
}
