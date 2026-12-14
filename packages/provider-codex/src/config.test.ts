import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { codexHomeDir, readUserMcpServerNames, userMcpServerNames } from './config.ts'

describe('userMcpServerNames', () => {
  it('lists the servers a Codex config defines, other than Corvus', () => {
    const toml = `
model = "gpt-5.4"

[mcp_servers.github]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-github"]

[mcp_servers.github.env]
GITHUB_TOKEN = "x"

[mcp_servers.docs-search]
url = "https://example.com/mcp"

[mcp_servers.corvus]
command = "corvus"

[mcp_servers."my.server"]
command = "x"

[mcp_servers.half]
startup_timeout_sec = 10
`
    expect(userMcpServerNames(toml)).toEqual(['github', 'docs-search'])
  })

  it('reads inline tables too', () => {
    expect(userMcpServerNames('mcp_servers = { fs = { command = "mcp-fs" } }')).toEqual(['fs'])
  })

  it('finds nothing in a config without servers or one that does not parse', () => {
    expect(userMcpServerNames('model = "o3"')).toEqual([])
    expect(userMcpServerNames('mcp_servers = "nope"')).toEqual([])
    expect(userMcpServerNames('[mcp_servers.github\ncommand = ')).toEqual([])
  })
})

describe('readUserMcpServerNames', () => {
  it('reads config.toml in the Codex home and finds nothing when it is missing', async () => {
    const dir = await tempDir('corvus-codex-home-')
    expect(await readUserMcpServerNames(dir)).toEqual([])
    await writeFile(join(dir, 'config.toml'), '[mcp_servers.fs]\ncommand = "mcp-fs"\n')
    expect(await readUserMcpServerNames(dir)).toEqual(['fs'])
  })
})

describe('codexHomeDir', () => {
  it('follows CODEX_HOME like Codex and falls back to ~/.codex', () => {
    expect(codexHomeDir({ CODEX_HOME: '/srv/codex' })).toBe('/srv/codex')
    expect(codexHomeDir({ CODEX_HOME: ' ' })).toBe(join(homedir(), '.codex'))
    expect(codexHomeDir({})).toBe(join(homedir(), '.codex'))
  })
})
