import { writeFakeCli } from '@corvus/testing/server'

export type FakeNdjsonCliOptions = {
  version?: string
  lines?: readonly unknown[]
  stderr?: string | readonly string[]
  exitCode?: number
  argvFile?: string
  cwdFile?: string
  pidFile?: string
  startsFile?: string
  hang?: boolean
}

export function writeFakeNdjsonCli(
  dir: string,
  name: string,
  opts: FakeNdjsonCliOptions = {},
): Promise<string> {
  const statements: string[] = [
    `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'`,
    `const args = process.argv.slice(2)`,
  ]

  if (opts.startsFile !== undefined) {
    statements.push(`appendFileSync(${JSON.stringify(opts.startsFile)}, 'start\\n')`)
  }
  if (opts.version !== undefined) {
    statements.push(
      `if (args.includes('--version')) { process.stdout.write(${JSON.stringify(`${opts.version}\n`)}); process.exit(0) }`,
    )
  }
  if (opts.pidFile !== undefined) {
    statements.push(`writeFileSync(${JSON.stringify(opts.pidFile)}, String(process.pid))`)
  }
  if (opts.cwdFile !== undefined) {
    statements.push(`writeFileSync(${JSON.stringify(opts.cwdFile)}, process.cwd())`)
  }
  if (opts.argvFile !== undefined) {
    statements.push(`writeFileSync(${JSON.stringify(opts.argvFile)}, JSON.stringify(args))`)
    if (!opts.hang) {
      statements.push(
        `writeFileSync(${JSON.stringify(`${opts.argvFile}.stdin`)}, readFileSync(0, 'utf8'))`,
      )
    }
  }
  if (opts.stderr !== undefined) {
    const text = Array.isArray(opts.stderr) ? `${opts.stderr.join('\n')}\n` : opts.stderr
    statements.push(`process.stderr.write(${JSON.stringify(text)})`)
  }
  if (opts.lines !== undefined) {
    for (const line of opts.lines) {
      statements.push(`process.stdout.write(${JSON.stringify(`${JSON.stringify(line)}\n`)})`)
    }
  }
  if (opts.hang) {
    statements.push(`setInterval(() => {}, 10_000)`)
  } else if (opts.exitCode !== undefined) {
    statements.push(`process.exit(${JSON.stringify(opts.exitCode)})`)
  }

  return writeFakeCli(dir, name, `${statements.join('\n')}\n`)
}

export type JsonRpcNotification = {
  method: string
  params?: unknown
}

export type JsonRpcMethodReply =
  | {
      notifications?: readonly JsonRpcNotification[]
      result?: unknown
      error?: { code: number; message: string; data?: unknown }
      afterNotifications?: readonly JsonRpcNotification[]
    }
  | 'ignore'

export type FakeJsonRpcCliOptions = {
  version?: string
  startsFile?: string
  traceFile?: string
  pidFile?: string
  methods?: Readonly<Record<string, JsonRpcMethodReply>>
  setupBody?: string
  handlerBody?: string
}

export function writeFakeJsonRpcCli(
  dir: string,
  name: string,
  opts: FakeJsonRpcCliOptions = {},
): Promise<string> {
  // Providers kill the CLI right after its final reply, so a trace write must never be seen half done.
  const saveTraceBody =
    opts.traceFile === undefined
      ? ''
      : `writeFileSync(${JSON.stringify(`${opts.traceFile}.tmp`)}, JSON.stringify(trace)); renameSync(${JSON.stringify(`${opts.traceFile}.tmp`)}, ${JSON.stringify(opts.traceFile)})`
  const lines: string[] = [
    `import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'`,
    `import { createInterface } from 'node:readline'`,
    `const argv = process.argv.slice(2)`,
  ]

  if (opts.startsFile !== undefined) {
    lines.push(`appendFileSync(${JSON.stringify(opts.startsFile)}, 'start\\n')`)
  }
  if (opts.version !== undefined) {
    lines.push(
      `if (argv.includes('--version')) { process.stdout.write(${JSON.stringify(`${opts.version}\n`)}); process.exit(0) }`,
    )
  }
  if (opts.pidFile !== undefined) {
    lines.push(`writeFileSync(${JSON.stringify(opts.pidFile)}, String(process.pid))`)
  }

  lines.push(
    `const trace = { argv, cwd: process.cwd(), requests: [], replies: {} }`,
    `const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')`,
    `const saveTrace = () => { ${saveTraceBody} }`,
  )

  if (opts.setupBody !== undefined) {
    lines.push(opts.setupBody)
  }

  lines.push(
    `const methods = ${JSON.stringify(opts.methods ?? {})}`,
    `const rl = createInterface({ input: process.stdin })`,
    `rl.on('line', (line) => {`,
    `  if (!line.trim()) return`,
    `  const msg = JSON.parse(line)`,
    `  if (msg.method) trace.requests.push({ method: msg.method, params: msg.params })`,
  )

  if (opts.handlerBody !== undefined) {
    lines.push(opts.handlerBody)
  } else {
    lines.push(
      `  if (!msg.method) {`,
      `    trace.replies[msg.id] = msg.result ?? msg.error`,
      `    saveTrace()`,
      `    return`,
      `  }`,
      `  saveTrace()`,
      `  const reply = Object.prototype.hasOwnProperty.call(methods, msg.method) ? methods[msg.method] : undefined`,
      `  if (!reply || reply === 'ignore') return`,
      `  if (Array.isArray(reply.notifications)) {`,
      `    for (const n of reply.notifications) send({ jsonrpc: '2.0', method: n.method, ...(n.params !== undefined ? { params: n.params } : {}) })`,
      `  }`,
      `  if (reply.error !== undefined) {`,
      `    send({ jsonrpc: '2.0', id: msg.id, error: reply.error })`,
      `  } else if (reply.result !== undefined) {`,
      `    send({ jsonrpc: '2.0', id: msg.id, result: reply.result })`,
      `  }`,
      `  if (Array.isArray(reply.afterNotifications)) {`,
      `    for (const n of reply.afterNotifications) send({ jsonrpc: '2.0', method: n.method, ...(n.params !== undefined ? { params: n.params } : {}) })`,
      `  }`,
    )
  }

  lines.push(`})`)

  return writeFakeCli(dir, name, `${lines.join('\n')}\n`)
}
