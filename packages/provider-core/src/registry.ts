import type { ChatProvider } from './types.ts'

export async function pickProvider(
  providers: readonly ChatProvider[],
  preferredId?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ChatProvider> {
  const envPreferred = env.CORVUS_PROVIDER?.trim() || undefined
  const targetId = preferredId ?? envPreferred

  if (targetId !== undefined) {
    const match = providers.find((provider) => provider.id === targetId)
    if (!match) {
      const known = providers.map((provider) => provider.id).join(', ')
      throw new Error(
        `Unknown chat provider '${targetId}'. Available providers: ${known || '(none)'}`,
      )
    }
    const detection = await match.detect()
    if (!detection.available) {
      throw new Error(
        `Chat provider '${match.id}' (${match.label}) is not available: ${detection.detail}`,
      )
    }
    return match
  }

  if (providers.length === 0) {
    throw new Error('No chat providers are configured')
  }

  const failures: string[] = []
  for (const provider of providers) {
    const detection = await provider.detect()
    if (detection.available) {
      return provider
    }
    failures.push(`${provider.id} (${provider.label}): ${detection.detail}`)
  }

  throw new Error(`No chat provider is available:\n- ${failures.join('\n- ')}`)
}
