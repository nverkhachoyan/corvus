import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseAcpModelState } from '@corvus/provider-acp/models'
import { createCorvusAcpServerRequestHandler } from '@corvus/provider-acp/permissions'
import { acpComplete, acpTurn, extractAcpSessionModel } from '@corvus/provider-acp/session'
import { createJsonRpcClient } from '@corvus/provider-core/jsonrpc'
import {
  cachedModelList,
  execCliVersion,
  formatPromptWithHistory,
  isRecord,
} from '@corvus/provider-core/process'
import type {
  ChatProvider,
  CompleteInput,
  CompleteResult,
  Detection,
  McpLaunch,
  ModelOption,
  TurnInput,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'

const PROBE_TIMEOUT_MS = 12_000

/** Built-in Grok CLI tools disabled so the agent can only reach study sources via Corvus MCP. */
const GROK_DISALLOWED_BUILTIN_TOOLS = [
  'run_terminal_command',
  'read_file',
  'search_replace',
  'write',
  'list_dir',
  'grep',
  'kill_command_or_subagent',
  'get_command_or_subagent_output',
  'scheduler_create',
  'scheduler_delete',
  'scheduler_list',
  'monitor',
  'workflow',
  'enter_plan_mode',
  'exit_plan_mode',
  'web_search',
  'web_fetch',
  'image_gen',
  'image_edit',
  'image_to_video',
  'reference_to_video',
  'Bash',
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'WebSearch',
  'WebFetch',
] as const

function buildGrokAgentProfile(system: string): string {
  const disallowed = GROK_DISALLOWED_BUILTIN_TOOLS.map((tool) => `  - ${tool}`).join('\n')
  const body =
    system.trim().length > 0
      ? system.trim()
      : 'You are Corvus, a read-only study assistant. Use only Corvus MCP tools.'
  return `---\nname: corvus-readonly\ndescription: Corvus read-only study assistant (MCP tools only)\ndisallowedTools:\n${disallowed}\n---\n${body}\n`
}

export type GrokProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

/** Static fallback models used when Grok CLI is unavailable or probing fails. */
export const GROK_MODELS: readonly ModelOption[] = [
  {
    id: 'default',
    label: 'Default',
    note: 'Your Grok CLI setting',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.7',
    label: 'Grok 4.7',
    note: 'Latest frontier model',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.7-build-fast',
    label: 'Grok 4.7 Fast',
    note: 'Fast variant',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.6',
    label: 'Grok 4.6',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.5',
    label: 'Grok 4.5',
    efforts: ['low', 'medium', 'high'],
  },
]

function buildGrokSpawnArgs(opts: {
  model?: string
  effort?: string
  profilePath?: string
}): string[] {
  const args: string[] = [
    '--permission-mode',
    'default',
    '--tools',
    '',
    '--disable-web-search',
    '--no-memory',
    '--no-plan',
    '--no-subagents',
    'agent',
    '--no-leader',
  ]
  if (opts.profilePath) {
    args.push('--agent-profile', opts.profilePath)
  }
  if (opts.model && opts.model !== 'default') {
    args.push('--model', opts.model)
  }
  if (opts.effort && opts.effort !== 'default') {
    args.push('--reasoning-effort', opts.effort)
  }
  args.push('stdio')
  return args
}

export async function probeGrokModels(opts: {
  bin: string
  workDir: string
  spawnFn?: typeof spawn
  timeoutMs?: number
}): Promise<readonly ModelOption[] | null> {
  try {
    await mkdir(opts.workDir, { recursive: true })
  } catch {
    return null
  }
  const client = createJsonRpcClient({
    bin: opts.bin,
    args: ['--no-memory', '--no-subagents', 'agent', '--no-leader', 'stdio'],
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
    onServerRequest: createCorvusAcpServerRequestHandler('corvus'),
  })
  try {
    const init = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
        _meta: { clientType: 'extension' },
      },
      opts.timeoutMs ?? PROBE_TIMEOUT_MS,
    )
    if (isRecord(init) && isRecord(init._meta)) {
      const parsed = parseAcpModelState(init._meta.modelState, 'Your Grok CLI setting')
      if (parsed) return parsed
    }
    return null
  } catch {
    return null
  } finally {
    await client.close()
  }
}

export function createGrokProvider(opts: GrokProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'grok'
  const spawnImpl = opts.spawnFn ?? spawn
  const listModels = cachedModelList(
    () => probeGrokModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    GROK_MODELS,
  )

  return {
    id: 'grok',
    label: 'Grok CLI',
    listModels,

    detect(): Promise<Detection> {
      return execCliVersion(bin, 'Grok CLI')
    },

    async complete(input: CompleteInput): Promise<CompleteResult> {
      if (input.signal?.aborted) {
        throw new Error('Cancelled')
      }
      await mkdir(opts.workDir, { recursive: true })
      const profilePath = join(opts.workDir, `.corvus-grok-profile-${randomUUID()}.md`)
      await writeFile(profilePath, buildGrokAgentProfile(input.system), 'utf8')
      try {
        return await acpComplete(
          {
            label: 'Grok CLI',
            bin,
            args: buildGrokSpawnArgs({ model: input.model, profilePath }),
            workDir: opts.workDir,
            spawnFn: spawnImpl,
            initMeta: { clientType: 'extension' },
            cancelMeta: { cancelTrigger: 'ctrl_c' },
          },
          input,
        )
      } finally {
        await rm(profilePath, { force: true }).catch(() => {})
      }
    },

    turn(input: TurnInput): AsyncIterable<ChatEvent> {
      return acpTurn(
        {
          label: 'Grok CLI',
          bin,
          workDir: opts.workDir,
          mcp: opts.mcp,
          spawnFn: spawnImpl,
          initMeta: { clientType: 'extension' },
          cancelMeta: { cancelTrigger: 'ctrl_c' },
          resumeMethod: 'auto',
          prepare: async () => {
            const profilePath = join(opts.workDir, `.corvus-grok-profile-${randomUUID()}.md`)
            try {
              await writeFile(profilePath, buildGrokAgentProfile(input.system), 'utf8')
            } catch (err) {
              await rm(profilePath, { force: true }).catch(() => {})
              const message = err instanceof Error ? err.message : String(err)
              throw new Error(`Failed to write Grok agent profile in '${opts.workDir}': ${message}`)
            }
            return {
              args: buildGrokSpawnArgs({
                model: input.model,
                effort: input.effort,
                profilePath,
              }),
              cleanup: () => rm(profilePath, { force: true }).catch(() => {}),
            }
          },
          applyModel: async ({
            client,
            sessionId,
            initResult,
            sessionResult,
            model,
            timeoutMs,
          }) => {
            let reportedModel = extractAcpSessionModel(sessionResult, initResult, model)
            if (model && model !== 'default' && reportedModel !== model) {
              try {
                await client.request('session/set_model', { sessionId, modelId: model }, timeoutMs)
                reportedModel = model
              } catch {
                // CLI --model flag already requested it; keep going if set_model isn't supported.
              }
            }
            return reportedModel
          },
          formatPrompt: (turnInput, isResume) =>
            isResume
              ? turnInput.prompt
              : formatPromptWithHistory(turnInput.prompt, turnInput.history),
        },
        input,
      )
    },
  }
}
