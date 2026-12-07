import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClaudeCodeProvider } from '@corvus/provider-claude-code'
import { createCodexProvider } from '@corvus/provider-codex'
import type { ChatProvider, McpLaunch } from '@corvus/provider-core/types'
import { createGeminiProvider } from '@corvus/provider-gemini'
import { createGrokProvider } from '@corvus/provider-grok'

export type ProviderRegistryOptions = {
  mcp: McpLaunch
  workDir: string
}

export function defaultMcpLaunch(dataDir: string): McpLaunch {
  const cliPath = resolve(fileURLToPath(new URL('./cli.ts', import.meta.url)))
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
