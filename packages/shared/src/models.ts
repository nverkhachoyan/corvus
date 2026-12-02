/**
 * Which agent answers (M19): a model choice, and the one order both the web app and the server
 * resolve it in: the chat's own choice → the notebook's default → the global default → the first
 * installed provider with its default model.
 */
import type { ProviderDto } from './index.ts'

/** The full set the composer's chip holds. `default` model or effort leaves it to the provider. */
export type ModelChoice = { provider: string; model: string; effort: string; fastMode: boolean }

/** Where a resolved choice came from; `first` is the first installed provider. */
export type ModelLevel = 'chat' | 'notebook' | 'global' | 'first'

/** A level that is set, in the order it is tried. */
export type ModelLevelChoice = { level: Exclude<ModelLevel, 'first'>; choice: ModelChoice }

export type ResolvedModel = {
  /** Clamped against what the provider offers now. */
  choice: ModelChoice
  level: ModelLevel
  /** Levels passed over because their provider isn't installed, in order. */
  skipped: ModelLevelChoice[]
}

/** The choice a provider's default model gives. */
export function providerDefault(provider: ProviderDto): ModelChoice {
  return clampChoice(
    { provider: provider.id, model: 'default', effort: 'default', fastMode: false },
    provider,
  )
}

/**
 * Clamps a choice against a provider: a model it no longer offers falls to its default, and an
 * effort or fast mode the model doesn't take is dropped.
 */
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

/**
 * The first level whose provider is installed, clamped, or the first installed provider's
 * default. Null when nothing is installed.
 */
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

/** "Claude Code · Opus 5.5": the provider and its model's short name, for one line of text. */
export function choiceLabel(choice: ModelChoice, providers: readonly ProviderDto[]): string {
  const provider = providers.find((p) => p.id === choice.provider)
  if (!provider) return choice.provider
  const option = provider.models.find((m) => m.id === choice.model)
  return option && option.label !== 'Default'
    ? `${provider.label} · ${shortModelName(option.label)}`
    : provider.label
}

/** A model option's short name: "Default · Opus 5.5" reads as "Opus 5.5". */
export function shortModelName(label: string): string {
  const parts = label.split(' · ')
  return parts.length > 1 && parts[0] === 'Default' ? parts.slice(1).join(' · ') : label
}
