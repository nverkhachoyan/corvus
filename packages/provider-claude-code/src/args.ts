import type { CompleteInput, McpLaunch, TurnInput } from '@corvus/provider-core/types'

export function buildTurnArgs(opts: {
  mcp: McpLaunch
  input: TurnInput
  sessionId: string
  isResume: boolean
}): string[] {
  const { mcp, input, sessionId, isResume } = opts
  const mcpConfig = JSON.stringify({
    mcpServers: {
      corvus: {
        command: mcp.command,
        args: mcp.args,
        env: { ...mcp.env, ...input.mcpEnv },
      },
    },
  })

  const args: string[] = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Without it, thinking blocks arrive with empty text (display "updates").
    '--thinking-display',
    'summarized',
    '--mcp-config',
    mcpConfig,
    '--strict-mcp-config',
    '--tools',
    '',
    '--allowedTools',
    'mcp__corvus__*',
    '--setting-sources',
    '',
    '--append-system-prompt',
    input.system,
  ]

  if (input.model && input.model !== 'default') {
    args.push('--model', input.model)
  }

  if (input.effort && input.effort !== 'default') {
    args.push('--effort', input.effort)
  }

  if (input.fastMode) {
    args.push('--fast-mode', 'on')
  }

  if (isResume) {
    args.push('--resume', sessionId)
  } else {
    args.push('--session-id', sessionId)
  }

  return args
}

export function buildCompleteArgs(input: CompleteInput): string[] {
  const args = [
    '-p',
    '--tools',
    '',
    '--strict-mcp-config',
    '--setting-sources',
    '',
    '--no-session-persistence',
    '--system-prompt',
    input.system,
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
  ]
  if (input.model && input.model !== 'default') args.push('--model', input.model)
  return args
}
