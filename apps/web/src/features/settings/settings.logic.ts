import {
  choiceLabel,
  clampChoice,
  type ModelChoice,
  type ResolvedModel,
} from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'

/** "Grok CLI isn't installed · using Claude Code · Opus 5.5", when a saved default was passed over. */
export function fallbackNote(
  resolved: ResolvedModel | null | undefined,
  providers: readonly ProviderDto[],
): string | null {
  const skipped = resolved?.skipped[0]
  if (!resolved || !skipped) return null
  const missing =
    providers.find((p) => p.id === skipped.choice.provider)?.label ?? skipped.choice.provider
  return `${missing} isn't installed · using ${choiceLabel(resolved.choice, providers)}`
}

/** What a picker shows: the saved choice while its provider is installed, else what's used. */
export function shownChoice(
  saved: ModelChoice | null,
  fallback: ModelChoice | null,
  providers: readonly ProviderDto[],
): ModelChoice | null {
  const provider = saved ? providers.find((p) => p.id === saved.provider && p.available) : undefined
  return saved && provider ? clampChoice(saved, provider) : fallback
}
