import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClaudeCodeProvider } from './claude-code.ts'
import type { ChatProvider, McpLaunch } from './types.ts'

export type ProviderRegistryOptions = {
  mcp: McpLaunch
  workDir: string
}

export function defaultMcpLaunch(dataDir: string): McpLaunch {
  const cliPath = resolve(fileURLToPath(new URL('../cli.ts', import.meta.url)))
  return {
    command: process.execPath,
    args: [cliPath, 'mcp'],
    env: { CORVUS_DATA_DIR: resolve(dataDir) },
  }
}

export function listProviders(opts: ProviderRegistryOptions): ChatProvider[] {
  return [createClaudeCodeProvider({ mcp: opts.mcp, workDir: opts.workDir })]
}

export async function pickProvider(
  providers: readonly ChatProvider[],
  preferredId?: string,
): Promise<ChatProvider> {
  if (preferredId !== undefined) {
    const match = providers.find((provider) => provider.id === preferredId)
    if (!match) {
      const known = providers.map((provider) => provider.id).join(', ')
      throw new Error(
        `Unknown chat provider '${preferredId}'. Available providers: ${known || '(none)'}`,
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
