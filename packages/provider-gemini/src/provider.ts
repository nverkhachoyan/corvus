import { spawn } from 'node:child_process'
import { applyAcpModelAndEffort } from '@corvus/provider-acp/models'
import { acpComplete, acpTurn } from '@corvus/provider-acp/session'
import {
  cachedModelList,
  execCliVersion,
  formatPromptWithSystemAndHistory,
} from '@corvus/provider-core/process'
import type {
  ChatProvider,
  CompleteInput,
  CompleteResult,
  Detection,
  McpLaunch,
  TurnInput,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import {
  ANTIGRAVITY_SPAWN_ARGS,
  extractGeminiSessionModel,
  GEMINI_MODELS,
  probeGeminiModels,
} from './models.ts'

export type GeminiProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

export function createGeminiProvider(opts: GeminiProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'agy'
  const spawnImpl = opts.spawnFn ?? spawn
  const listModels = cachedModelList(
    () => probeGeminiModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    GEMINI_MODELS,
  )

  return {
    id: 'gemini',
    label: 'Antigravity',
    listModels,

    detect(): Promise<Detection> {
      return execCliVersion(bin, 'Antigravity')
    },

    complete(input: CompleteInput): Promise<CompleteResult> {
      return acpComplete(
        {
          label: 'Antigravity',
          bin,
          args: [...ANTIGRAVITY_SPAWN_ARGS],
          workDir: opts.workDir,
          spawnFn: spawnImpl,
          inlineSystem: true,
        },
        input,
      )
    },

    turn(input: TurnInput): AsyncIterable<ChatEvent> {
      return acpTurn(
        {
          label: 'Antigravity',
          bin,
          args: [...ANTIGRAVITY_SPAWN_ARGS],
          workDir: opts.workDir,
          mcp: opts.mcp,
          spawnFn: spawnImpl,
          resumeMethod: 'load',
          applyModel: ({ client, sessionId, sessionResult, model, effort, timeoutMs }) =>
            applyAcpModelAndEffort({
              client,
              sessionId,
              sessionResult,
              model,
              effort,
              currentModel: extractGeminiSessionModel(sessionResult, model),
              timeoutMs,
            }),
          formatPrompt: (turnInput, isResume) =>
            isResume
              ? turnInput.prompt
              : formatPromptWithSystemAndHistory(
                  turnInput.system,
                  turnInput.prompt,
                  turnInput.history,
                  true,
                ),
        },
        input,
      )
    },
  }
}
