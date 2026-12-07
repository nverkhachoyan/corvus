import type { ModelChoice, ResolvedModel } from './models.ts'

export type SettingsDto = {
  defaultModel: ModelChoice | null
  resolved: ResolvedModel | null
  showThinking: boolean
}

export type UpdateSettingsRequest = {
  defaultModel?: ModelChoice | null
  showThinking?: boolean
}
