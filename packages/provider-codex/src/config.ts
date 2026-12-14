import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isRecord } from '@corvus/provider-core/process'
import { parse } from 'smol-toml'
import { CORVUS_MCP_SERVER } from './protocol.ts'

// Codex splits `-c` keys on dots, so only these names can be turned off from the command line.
const OVERRIDABLE_NAME = /^[A-Za-z0-9_-]+$/

export function codexHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.CODEX_HOME?.trim()
  return configured ? configured : join(homedir(), '.codex')
}

/** Names of the MCP servers a Codex config.toml defines, other than Corvus's own. */
export function userMcpServerNames(configToml: string): string[] {
  let config: unknown
  try {
    config = parse(configToml)
  } catch {
    return []
  }
  if (!isRecord(config) || !isRecord(config.mcp_servers)) return []
  return Object.entries(config.mcp_servers)
    .filter(
      ([name, server]) =>
        name !== CORVUS_MCP_SERVER &&
        OVERRIDABLE_NAME.test(name) &&
        isRecord(server) &&
        (typeof server.command === 'string' || typeof server.url === 'string'),
    )
    .map(([name]) => name)
}

export async function readUserMcpServerNames(codexHome: string): Promise<string[]> {
  try {
    return userMcpServerNames(await readFile(join(codexHome, 'config.toml'), 'utf8'))
  } catch {
    return []
  }
}
