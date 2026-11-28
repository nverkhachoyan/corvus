import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClaudeCodeProvider } from './claude-code.ts'
import { createCodexProvider } from './codex.ts'
import { createGeminiProvider } from './gemini.ts'
import { createGrokProvider } from './grok.ts'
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
  const shared = { mcp: opts.mcp, workDir: opts.workDir }
  return [
    createClaudeCodeProvider(shared),
    createCodexProvider(shared),
    createGeminiProvider(shared),
    createGrokProvider(shared),
  ]
}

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
