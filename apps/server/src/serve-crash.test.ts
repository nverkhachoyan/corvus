import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url))

async function freePort(): Promise<number> {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  server.close()
  if (typeof address !== 'object' || address === null) throw new Error('no port')
  return address.port
}

type Served = {
  child: ChildProcess
  port: number
  stderr: () => string
  exited: Promise<number | null>
  waitFor: (what: () => boolean, label: string) => Promise<void>
}

const running: ChildProcess[] = []

afterEach(() => {
  for (const child of running.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
})

// SIGUSR2 runs `onSignal` inside the server process, after it is listening.
async function serveWith(onSignal: string): Promise<Served> {
  const dir = await tempDir('corvus-serve-crash-')
  const port = await freePort()
  const hook = `data:text/javascript,${encodeURIComponent(`process.on('SIGUSR2', () => { ${onSignal} })`)}`
  const child = spawn(
    process.execPath,
    [
      '--disable-warning=ExperimentalWarning',
      '--import',
      hook,
      CLI,
      'serve',
      '--no-web',
      '--port',
      String(port),
    ],
    {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '', CORVUS_DATA_DIR: join(dir, 'data') },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  running.push(child)
  let out = ''
  let err = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    out += chunk.toString()
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    err += chunk.toString()
  })
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => resolve(code))
  })
  const waitFor = async (what: () => boolean, label: string) => {
    const deadline = Date.now() + 20_000
    while (!what()) {
      if (child.exitCode !== null)
        throw new Error(`exited ${child.exitCode} before ${label}: ${err}`)
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}: ${out}${err}`)
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
  await waitFor(() => out.includes(`API on http://127.0.0.1:${port}`), 'the server to listen')
  return { child, port, stderr: () => err, exited, waitFor }
}

describe.skipIf(process.platform === 'win32')('corvus serve crash guard', () => {
  it('logs a rejection nobody handled and keeps answering requests', async () => {
    const served = await serveWith(`Promise.reject(new Error('stray rejection'))`)

    served.child.kill('SIGUSR2')
    await served.waitFor(() => served.stderr().includes('stray rejection'), 'the logged rejection')

    expect(served.stderr()).toContain(
      'corvus: a background task failed (a bug; the server keeps running): Error: stray rejection',
    )
    const res = await fetch(`http://127.0.0.1:${served.port}/api/build`)
    expect(res.status).toBe(200)

    served.child.kill('SIGTERM')
    expect(await served.exited).toBe(0)
  }, 30_000)

  it('shuts down through the normal path and exits 1 on an uncaught exception', async () => {
    const served = await serveWith(`setImmediate(() => { throw new Error('handler blew up') })`)
    const started = Date.now()

    served.child.kill('SIGUSR2')

    expect(await served.exited).toBe(1)
    expect(Date.now() - started).toBeLessThan(8000)
    expect(served.stderr()).toContain(
      'corvus: unexpected error, stopping the server: Error: handler blew up',
    )
  }, 30_000)
})
