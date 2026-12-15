import type { ProviderDto } from './providers.ts'

export type ModelChoice = { provider: string; model: string; effort: string; fastMode: boolean }

type ModelLevel = 'chat' | 'background' | 'notebook' | 'global' | 'first'

export type ModelLevelChoice = { level: Exclude<ModelLevel, 'first'>; choice: ModelChoice }

export type ResolvedModel = {
  choice: ModelChoice
  level: ModelLevel
  /** Levels skipped because their provider is not installed, in resolution order. */
  skipped: ModelLevelChoice[]
}

function providerDefault(provider: ProviderDto): ModelChoice {
  return clampChoice(
    { provider: provider.id, model: 'default', effort: 'default', fastMode: false },
    provider,
  )
}

export function clampChoice(choice: ModelChoice, provider: ProviderDto): ModelChoice {
  if (provider.models.length === 0) {
    return { provider: provider.id, model: 'default', effort: 'default', fastMode: false }
  }
  const option =
    provider.models.find((m) => m.id === choice.model) ??
    provider.models.find((m) => m.id === 'default')
  const effort =
    choice.effort !== 'default' && option?.efforts?.includes(choice.effort)
      ? choice.effort
      : 'default'
  const fastMode = choice.fastMode && Boolean(option?.fastMode) && !provider.fastModeUnavailable
  return { provider: provider.id, model: option?.id ?? 'default', effort, fastMode }
}

/** Resolves the first available level (clamped), else the first available provider's default. */
export function resolveModelChoice(
  levels: readonly (ModelLevelChoice | null)[],
  providers: readonly ProviderDto[],
): ResolvedModel | null {
  const skipped: ModelLevelChoice[] = []
  for (const entry of levels) {
    if (!entry) continue
    const provider = providers.find((p) => p.id === entry.choice.provider && p.available)
    if (provider)
      return { choice: clampChoice(entry.choice, provider), level: entry.level, skipped }
    skipped.push(entry)
  }
  const first = providers.find((p) => p.available)
  return first ? { choice: providerDefault(first), level: 'first', skipped } : null
}

export function choiceLabel(choice: ModelChoice, providers: readonly ProviderDto[]): string {
  const provider = providers.find((p) => p.id === choice.provider)
  if (!provider) return choice.provider
  const option = provider.models.find((m) => m.id === choice.model)
  return option && option.label !== 'Default'
    ? `${provider.label} · ${shortModelName(option.label)}`
    : provider.label
}

/** Strips a leading `"Default · "` prefix from a model label. */
export function shortModelName(label: string): string {
  const parts = label.split(' · ')
  return parts.length > 1 && parts[0] === 'Default' ? parts.slice(1).join(' · ') : label
}
