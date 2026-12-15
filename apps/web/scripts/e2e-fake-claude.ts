// A stand-in for the `claude` CLI that the e2e smoke test puts first on PATH. It answers
// `--version`; for a chat turn it launches the MCP server from its --mcp-config, calls the real
// `search` tool (or `edit_file` / `write_file` when asked to edit or start a note) and prints
// Claude Code stream-json citing what it found or saying what it changed. Asked to walk through
// a heron's hunt, it streams the start of an answer, writes its pid to E2E_FAKE_CLAUDE_DIR and
// hangs until it is stopped. A background completion (the notebook overview) gets a fixed reply.
// The model probe gets no answer, so the server keeps its built-in model list. No model and no
// network.

import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  answerChunks,
  completeLines,
  type FakeClaudeMode,
  failureLine,
  fakeClaudeMode,
  finishLines,
  HANG_PID_FILE,
  isRecord,
  planFor,
  SMOKE_OVERVIEW,
  type ToolCall,
  type ToolOutcome,
  textDeltaLine,
  toolLines,
  turnAnswer,
} from './e2e-fake-claude.logic.ts'

const MCP_TIMEOUT_MS = 20_000
// A Stop that never reaches the CLI must not leave it running for the rest of the CI job.
const HANG_LIMIT_MS = 120_000

type TurnMode = Extract<FakeClaudeMode, { kind: 'turn' }>

function print(line: unknown): void {
  process.stdout.write(`${JSON.stringify(line)}\n`)
}

async function readStdin(): Promise<string> {
  let text = ''
  for await (const chunk of process.stdin) text += String(chunk)
  return text
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return JSON.stringify(content)
  return content
    .map((item: unknown) => (isRecord(item) && typeof item.text === 'string' ? item.text : ''))
    .join('\n')
}

async function callTool(mode: TurnMode, call: ToolCall): Promise<ToolOutcome> {
  const child = spawn(mode.mcp.command, mode.mcp.args, {
    env: { ...process.env, ...mode.mcp.env },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map<number, (message: Record<string, unknown>) => void>()
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (isRecord(message) && typeof message.id === 'number') pending.get(message.id)?.(message)
  })
  const exited = new Promise<never>((_, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error(`corvus mcp exited with ${code}`)))
  })
  let nextId = 0
  const request = (method: string, params: unknown): Promise<Record<string, unknown>> => {
    const id = ++nextId
    const answered = new Promise<Record<string, unknown>>((resolve) => pending.set(id, resolve))
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    return Promise.race([answered, exited])
  }

  const timer = setTimeout(() => child.kill('SIGKILL'), MCP_TIMEOUT_MS)
  try {
    await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'corvus-e2e-fake-claude', version: '0' },
    })
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    )
    const reply = await request('tools/call', { name: call.name, arguments: call.input })
    const result = reply.result
    if (!isRecord(result)) return { output: JSON.stringify(reply.error ?? reply), isError: true }
    return { output: textOf(result.content), isError: result.isError === true }
  } catch (err) {
    return { output: err instanceof Error ? err.message : String(err), isError: true }
  } finally {
    clearTimeout(timer)
    exited.catch(() => {})
    child.stdin.end()
    child.kill('SIGTERM')
  }
}

async function hang(sessionId: string): Promise<void> {
  const dir = process.env.E2E_FAKE_CLAUDE_DIR
  if (dir) await writeFile(join(dir, HANG_PID_FILE), String(process.pid))
  await new Promise((resolve) => setTimeout(resolve, HANG_LIMIT_MS))
  print(failureLine(sessionId, `The fake Claude CLI was not stopped within ${HANG_LIMIT_MS} ms`))
  process.exitCode = 1
}

async function turn(mode: TurnMode): Promise<void> {
  const started = Date.now()
  const plan = planFor(await readStdin())
  const outcome = await callTool(mode, plan.call)
  for (const line of toolLines(mode.sessionId, plan.call, outcome)) print(line)
  const result = turnAnswer(plan, outcome)
  if ('failure' in result) {
    print(failureLine(mode.sessionId, result.failure))
    return
  }
  const { answer } = result
  for (const chunk of answerChunks(answer)) {
    print(textDeltaLine(mode.sessionId, chunk))
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  if (plan.hang) {
    await hang(mode.sessionId)
    return
  }
  for (const line of finishLines(mode.sessionId, answer, Date.now() - started)) print(line)
}

const mode = fakeClaudeMode(process.argv.slice(2))
if (mode.kind === 'version') {
  process.stdout.write('2.1.0 (Claude Code; fake for the e2e smoke test)\n')
} else if (mode.kind === 'turn') {
  await turn(mode)
} else if (mode.kind === 'complete') {
  await readStdin()
  for (const line of completeLines(SMOKE_OVERVIEW)) print(line)
}
