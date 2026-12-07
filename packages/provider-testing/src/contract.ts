import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatProvider, McpLaunch } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { collect, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { writeFakeNdjsonCli } from './cli.ts'
import { TEST_MCP } from './fake.ts'

export type DoneEvent = Extract<ChatEvent, { type: 'done' }>

export function expectTerminalDone(
  events: readonly ChatEvent[],
  expectedStatus?: DoneEvent['status'],
): DoneEvent {
  const doneEvents = events.filter((event): event is DoneEvent => event.type === 'done')
  expect(doneEvents).toHaveLength(1)
  const last = events.at(-1)
  expect(last?.type).toBe('done')
  const done = doneEvents[0]
  if (!done) throw new Error('Expected terminal done event')
  if (expectedStatus !== undefined) {
    expect(done.status).toBe(expectedStatus)
  }
  if (done.status === 'failed') {
    expect(typeof done.error).toBe('string')
    expect(done.error?.trim().length).toBeGreaterThan(0)
  }
  return done
}

export type ProviderContractSpec = {
  id: string
  label: string
  create: (opts: { bin: string; workDir: string; mcp: McpLaunch }) => ChatProvider
  writeSuccessCli?: (dir: string) => Promise<string>
}

export function describeProviderContract(spec: ProviderContractSpec): void {
  describe(`${spec.id} provider contract`, () => {
    it('detects installed, missing, and failing binaries', async () => {
      const dir = await tempDir(`corvus-contract-${spec.id}-detect-`)
      const okBin = await writeFakeNdjsonCli(dir, 'cli-ok', { version: '1.2.3-test' })
      const failBin = await writeFakeNdjsonCli(dir, 'cli-fail', {
        stderr: 'broken cli binary\n',
        exitCode: 1,
      })

      const okProvider = spec.create({ bin: okBin, workDir: dir, mcp: TEST_MCP })
      expect(okProvider.id).toBe(spec.id)
      expect(okProvider.label).toBe(spec.label)
      expect(await okProvider.detect()).toEqual({ available: true, detail: '1.2.3-test' })

      const missingBin = join(dir, 'missing-cli')
      const missingDet = await spec
        .create({ bin: missingBin, workDir: dir, mcp: TEST_MCP })
        .detect()
      expect(missingDet.available).toBe(false)
      expect(missingDet.detail).toContain(missingBin)
      expect(missingDet.detail).toContain('not found in PATH')

      const failDet = await spec.create({ bin: failBin, workDir: dir, mcp: TEST_MCP }).detect()
      expect(failDet.available).toBe(false)
      expect(failDet.detail).toContain('broken cli binary')
    })

    it('returns static models starting with default on listModels({ probe: false }) without spawning', async () => {
      const dir = await tempDir(`corvus-contract-${spec.id}-models-`)
      const startsFile = join(dir, 'starts.log')
      const bin = await writeFakeNdjsonCli(dir, 'cli-probe', { startsFile })
      const provider = spec.create({ bin, workDir: dir, mcp: TEST_MCP })

      const models = await provider.listModels({ probe: false })
      expect(models.length).toBeGreaterThan(0)
      expect(models[0]?.id).toBe('default')
      expect(models[0]?.label.trim().length).toBeGreaterThan(0)
      await expect(readFile(startsFile, 'utf8')).rejects.toThrow()

      const missingProvider = spec.create({
        bin: join(dir, 'missing-cli'),
        workDir: dir,
        mcp: TEST_MCP,
      })
      const fallback = await missingProvider.listModels()
      expect(fallback.length).toBeGreaterThan(0)
      expect(fallback[0]?.id).toBe('default')
    })

    it('yields a single interrupted done event without spawning when aborted before start', async () => {
      const dir = await tempDir(`corvus-contract-${spec.id}-abort-`)
      const startsFile = join(dir, 'starts.log')
      const bin = await writeFakeNdjsonCli(dir, 'cli-abort', { startsFile })
      const provider = spec.create({ bin, workDir: dir, mcp: TEST_MCP })

      const ac = new AbortController()
      ac.abort()
      const events = await collect(
        provider.turn({ prompt: 'Hello', system: 'System', history: [], signal: ac.signal }),
      )

      const done = expectTerminalDone(events, 'interrupted')
      expect(events).toEqual([done])
      await expect(readFile(startsFile, 'utf8')).rejects.toThrow()
    })

    it('ends every turn with a single terminal done event on missing, crashing, and completed runs', async () => {
      const dir = await tempDir(`corvus-contract-${spec.id}-done-`)

      const missingProvider = spec.create({
        bin: join(dir, 'missing-cli'),
        workDir: dir,
        mcp: TEST_MCP,
      })
      const missingEvents = await collect(
        missingProvider.turn({ prompt: 'Hi', system: 'System', history: [] }),
      )
      expectTerminalDone(missingEvents, 'failed')

      const crashBin = await writeFakeNdjsonCli(dir, 'cli-crash', {
        stderr: 'fatal contract crash\n',
        exitCode: 1,
      })
      const crashProvider = spec.create({ bin: crashBin, workDir: dir, mcp: TEST_MCP })
      const crashEvents = await collect(
        crashProvider.turn({ prompt: 'Hi', system: 'System', history: [] }),
      )
      const crashDone = expectTerminalDone(crashEvents, 'failed')
      expect(crashDone.error).toContain('fatal contract crash')

      if (spec.writeSuccessCli) {
        const okBin = await spec.writeSuccessCli(dir)
        const okProvider = spec.create({ bin: okBin, workDir: dir, mcp: TEST_MCP })
        const okEvents = await collect(
          okProvider.turn({ prompt: 'Hi', system: 'System', history: [] }),
        )
        expectTerminalDone(okEvents, 'completed')
      }
    })
  })
}
