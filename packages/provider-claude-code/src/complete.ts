import type { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { getErrnoCode, isRecord, killProcessGroup } from '@corvus/provider-core/process'
import type { CompleteInput, CompleteResult } from '@corvus/provider-core/types'
import { buildCompleteArgs } from './args.ts'

const COMPLETE_TIMEOUT_MS = 15 * 60_000

export async function claudeComplete(
  opts: { bin: string; spawnFn: typeof spawn; workDir: string },
  input: CompleteInput,
): Promise<CompleteResult> {
  await mkdir(opts.workDir, { recursive: true })
  const args = buildCompleteArgs(input)
  const content = [
    ...(input.images ?? []).map((image) => ({
      type: 'image',
      source: {
        type: 'base64',
        media_type: image.mediaType,
        data: Buffer.from(image.data).toString('base64'),
      },
    })),
    { type: 'text', text: input.text },
  ]
  const message = JSON.stringify({ type: 'user', message: { role: 'user', content } })
  // A Claude Code session's own marker would make the child refuse to start inside it.
  const env = { ...process.env }
  delete env.CLAUDECODE

  return await new Promise<CompleteResult>((resolveResult, reject) => {
    let child: ReturnType<typeof spawn>
    try {
      child = opts.spawnFn(opts.bin, args, {
        cwd: opts.workDir,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      })
    } catch (err) {
      reject(
        new Error(
          `Failed to start '${opts.bin}': ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
      return
    }
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr = (stderr + chunk.toString()).slice(-4000)
    })
    const timer = setTimeout(() => {
      killProcessGroup(child.pid, 'SIGKILL')
    }, input.timeoutMs ?? COMPLETE_TIMEOUT_MS)
    const onAbort = () => killProcessGroup(child.pid, 'SIGTERM')
    input.signal?.addEventListener('abort', onAbort, { once: true })
    child.once('error', (err) => {
      clearTimeout(timer)
      reject(
        getErrnoCode(err) === 'ENOENT'
          ? new Error(`Claude Code CLI ('${opts.bin}') not found in PATH`)
          : err,
      )
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      let model: string | null = null
      let result: Record<string, unknown> | null = null
      for (const line of stdout.split('\n')) {
        let event: unknown
        try {
          event = JSON.parse(line)
        } catch {
          continue
        }
        if (!isRecord(event)) continue
        if (event.type === 'system' && typeof event.model === 'string') model = event.model
        if (event.type === 'result') result = event
      }
      if (input.signal?.aborted) {
        reject(new Error('Cancelled'))
        return
      }
      if (!result || result.is_error === true || typeof result.result !== 'string') {
        const why =
          (result && typeof result.result === 'string' && result.result) ||
          stderr.trim().split('\n').slice(-3).join('\n') ||
          `exit code ${code}`
        reject(new Error(`Claude Code failed: ${why}`))
        return
      }
      resolveResult({
        text: result.result,
        model,
        costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
      })
    })
    child.stdin?.end(`${message}\n`)
  })
}
