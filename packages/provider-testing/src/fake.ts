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

export const TEST_MCP: McpLaunch = {
  command: '/usr/bin/node',
  args: ['/abs/corvus/apps/server/src/cli.ts', 'mcp'],
  env: { CORVUS_DATA_DIR: '/abs/corvus/data' },
}

export type TurnHandler = (input: TurnInput) => AsyncIterable<ChatEvent> | Iterable<ChatEvent>

export type FakeProviderOptions = {
  id?: string
  label?: string
  detect?: Detection | (() => Detection | Promise<Detection>)
  models?:
    | readonly ModelOption[]
    | ((opts?: { probe?: boolean }) => readonly ModelOption[] | Promise<readonly ModelOption[]>)
  fastModeUnavailable?: string | null | (() => string | null | Promise<string | null>)
  turn?: TurnHandler
  complete?: (input: CompleteInput) => CompleteResult | Promise<CompleteResult>
}

export type FakeProvider = ChatProvider & {
  readonly calls: TurnInput[]
  readonly completeCalls: CompleteInput[]
  readonly scriptedTurns: TurnHandler[]
}

const DEFAULT_MODELS: readonly ModelOption[] = [{ id: 'default', label: 'Default' }]

export function createFakeProvider(opts: FakeProviderOptions = {}): FakeProvider {
  const calls: TurnInput[] = []
  const completeCalls: CompleteInput[] = []
  const scriptedTurns: TurnHandler[] = []

  const provider: FakeProvider = {
    id: opts.id ?? 'fake',
    label: opts.label ?? 'Fake',
    calls,
    completeCalls,
    scriptedTurns,

    async detect(): Promise<Detection> {
      if (typeof opts.detect === 'function') return opts.detect()
      return opts.detect ?? { available: true, detail: 'ready' }
    },

    async listModels(probeOpts?: { probe?: boolean }): Promise<readonly ModelOption[]> {
      if (typeof opts.models === 'function') return opts.models(probeOpts)
      return opts.models ?? DEFAULT_MODELS
    },

    async *turn(input: TurnInput): AsyncIterable<ChatEvent> {
      calls.push(input)
      const handler = scriptedTurns.shift() ?? opts.turn
      if (!handler) {
        yield { type: 'done', status: 'completed' }
        return
      }
      yield* handler(input)
    },
  }

  if (opts.fastModeUnavailable !== undefined) {
    const fastMode = opts.fastModeUnavailable
    provider.fastModeUnavailable = async () =>
      typeof fastMode === 'function' ? fastMode() : fastMode
  }

  if (opts.complete !== undefined) {
    const completeFn = opts.complete
    provider.complete = async (input: CompleteInput) => {
      completeCalls.push(input)
      return completeFn(input)
    }
  }

  return provider
}
