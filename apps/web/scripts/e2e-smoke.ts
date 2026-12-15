// Drives the built web app against a real `corvus serve` in a fresh data dir: seeds a notebook,
// a folder source and a book with the CLI, then opens the home page, the Reader, the sources page
// and a search in a browser, and asks a question in the chat. A fake `claude` CLI first on PATH
// (e2e-fake-claude.ts) answers it through the real `corvus mcp`, then edits the note and starts a
// new one when asked, and the test undoes both from the chat; last it stops an answer mid-turn.
// Fails on a page error, a console
// error or a failed API request, which the web tests (all on the fake API) can't see. Needs
// `pnpm build` and a Playwright browser first.
// `E2E_BROWSER=firefox` picks the engine; `E2E_ARTIFACTS=<dir>` keeps a screenshot and the server
// log of a failed run.

import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { type Browser, chromium, firefox, type Page } from 'playwright'
import {
  HANG_PID_FILE,
  SMOKE_CREATE,
  SMOKE_CREATE_ANSWER,
  SMOKE_CREATE_REQUEST,
  SMOKE_EDIT,
  SMOKE_EDIT_ANSWER,
  SMOKE_EDIT_REQUEST,
  SMOKE_OVERVIEW,
  SMOKE_STOP_PARTIAL,
  SMOKE_STOP_REQUEST,
} from './e2e-fake-claude.logic.ts'
import {
  type Problem,
  problemFromConsole,
  problemFromRequestFailure,
  problemFromResponse,
  stoppedAnswerProblem,
} from './e2e-smoke.logic.ts'

const run = promisify(execFile)
const repoRoot = join(import.meta.dirname, '..', '..', '..')
const cli = join(repoRoot, 'apps', 'server', 'src', 'cli.ts')
const distIndex = join(repoRoot, 'apps', 'web', 'dist', 'index.html')
const fakeClaude = join(import.meta.dirname, 'e2e-fake-claude.ts')
const STEP_TIMEOUT_MS = 15_000

const NOTEBOOK_ID = 'smoke'
const NOTEBOOK = 'Smoke notebook'
const BOOK_ID = 'heron'
const BOOK_TITLE = 'Field Notes on Herons'
const SECTION_TITLE = 'Standing Still'
const SECTION_TEXT = 'The heron waits in the shallows until the fish forgets it is there.'
const NOTE_PATH = 'notes/photosynthesis.md'
const NOTE_REF = `notes:${NOTE_PATH}#L1-3`
const NOTE_TEXT = `# Photosynthesis\n\nChlorophyll absorbs mostly blue and red light.\n`
const EDITED_NOTE = NOTE_TEXT.replace(SMOKE_EDIT.old, SMOKE_EDIT.new)
const CREATED_PATH = SMOKE_CREATE.ref.slice('notes:'.length)
const QUESTION = 'What light does chlorophyll absorb?'

type SmokePaths = { folder: string; fakeClaudeDir: string }

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

async function corvus(env: NodeJS.ProcessEnv, ...args: string[]): Promise<string> {
  const { stdout } = await run(process.execPath, [cli, ...args], { cwd: repoRoot, env })
  return stdout
}

async function installFakeClaude(root: string): Promise<string> {
  const bin = join(root, 'bin')
  await mkdir(bin, { recursive: true })
  const claude = join(bin, 'claude')
  await writeFile(
    claude,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeClaude)} "$@"\n`,
  )
  await chmod(claude, 0o755)
  return bin
}

async function seed(root: string, env: NodeJS.ProcessEnv): Promise<void> {
  await corvus(env, 'notebook', 'add', NOTEBOOK, '--id', NOTEBOOK_ID)
  const inNotebook = ['--notebook', NOTEBOOK_ID]

  const folder = join(root, 'study-notes')
  await mkdir(join(folder, 'notes'), { recursive: true })
  await writeFile(join(folder, NOTE_PATH), NOTE_TEXT)
  await corvus(env, 'source', 'add', 'notes', folder, '--kind', 'folder', ...inNotebook)

  const book = join(root, 'heron-book')
  await mkdir(join(book, 'chapters'), { recursive: true })
  await writeFile(
    join(book, 'chapters', '01-waiting.md'),
    `# Waiting\n\n## ${SECTION_TITLE}\n\n${SECTION_TEXT}\n\n## Striking\n\nThen it strikes, faster than the eye.\n`,
  )
  await corvus(
    env,
    'book',
    'add',
    BOOK_ID,
    book,
    '--chapter',
    '01',
    '--title',
    BOOK_TITLE,
    '--author',
    'A. Wader',
    ...inNotebook,
  )
  await corvus(env, 'index', ...inNotebook)
}

function startServer(env: NodeJS.ProcessEnv, port: number, log: string[]): ChildProcess {
  const child = spawn(process.execPath, [cli, 'serve', '--port', String(port)], {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding('utf8')
    stream?.on('data', (chunk: string) => log.push(chunk))
  }
  return child
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
  await exited
  clearTimeout(timer)
}

async function waitForServer(base: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`corvus serve exited with ${child.exitCode}`)
    try {
      const response = await fetch(`${base}/api/notebooks`)
      if (response.ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('corvus serve did not answer within 30 s')
}

async function step(name: string, body: () => Promise<void>): Promise<void> {
  const started = Date.now()
  await body()
  console.log(`ok  ${name} (${Date.now() - started} ms)`)
}

async function waitUntil(what: string, check: () => Promise<boolean> | boolean): Promise<void> {
  const deadline = Date.now() + STEP_TIMEOUT_MS
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err instanceof Error && 'code' in err && err.code === 'EPERM'
  }
}

async function expectFile(path: string, text: string, what: string): Promise<void> {
  const deadline = Date.now() + STEP_TIMEOUT_MS
  let found = await readFile(path, 'utf8')
  while (found !== text && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    found = await readFile(path, 'utf8')
  }
  if (found !== text)
    throw new Error(`${what}: expected ${JSON.stringify(text)}, found ${JSON.stringify(found)}`)
}

async function smoke(page: Page, base: string, paths: SmokePaths): Promise<void> {
  const notebook = `${base}/#/n/${NOTEBOOK_ID}`
  const notePath = join(paths.folder, NOTE_PATH)
  const createdPath = join(paths.folder, CREATED_PATH)
  const composer = page.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
  let chatUrl = ''

  await step('home lists the notebook', async () => {
    await page.goto(`${base}/`)
    await page.getByRole('list', { name: 'Notebooks' }).getByText(NOTEBOOK).waitFor()
  })

  await step('notebook opens with the book in its Library', async () => {
    await page.goto(notebook)
    await page.getByRole('button', { name: new RegExp(`Book: ${BOOK_TITLE}`) }).waitFor()
  })

  await step('Reader opens the book and a section', async () => {
    await page.goto(`${notebook}/read/${BOOK_ID}`)
    const reader = page.getByRole('region', { name: BOOK_TITLE })
    await reader.getByRole('heading', { name: /Waiting/ }).waitFor()
    await reader.getByRole('link', { name: 'Start reading' }).click()
    await reader.getByRole('heading', { name: SECTION_TITLE, level: 1 }).waitFor()
    await reader.getByText(SECTION_TEXT).waitFor()
  })

  await step('sources page lists both sources', async () => {
    await page.goto(`${notebook}/sources`)
    await page.getByText('Kept by Corvus').first().waitFor()
    await page
      .getByText(/study-notes/)
      .first()
      .waitFor()
  })

  await step('search finds the note and opens it', async () => {
    await page.goto(notebook)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByLabel('Search chats, library, code, and commands').fill('chlorophyll')
    await page
      .getByRole('option')
      .filter({ hasText: /photosynthesis/i })
      .first()
      .click()
    await page
      .getByText(/Chlorophyll absorbs mostly blue/)
      .first()
      .waitFor()
  })

  await step('chat answers through the provider CLI and corvus mcp', async () => {
    await page.goto(`${notebook}/chat`)
    await page.getByText(SMOKE_OVERVIEW).waitFor()
    await composer.fill(QUESTION)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('blue and red', { exact: true }).waitFor()
    await page.getByRole('button', { name: `Open ${NOTE_REF}` }).waitFor()
    await page.waitForFunction(
      (prefix) => window.location.hash.startsWith(prefix),
      `#/n/${NOTEBOOK_ID}/chat/`,
    )
    chatUrl = page.url()
  })

  await step('the answer is stored and its cite opens the note', async () => {
    await page.reload()
    await page.getByText(QUESTION).first().waitFor()
    await page.getByText('blue and red', { exact: true }).waitFor()
    await page.getByRole('button', { name: `Open ${NOTE_REF}` }).click()
    await page
      .getByRole('region', { name: 'File viewer' })
      .getByText(/Chlorophyll absorbs mostly blue/)
      .first()
      .waitFor()
  })

  const undoEdit = `Undo the edits to notes:${NOTE_PATH}`

  await step('the agent edits the note through corvus mcp', async () => {
    await page.goto(chatUrl)
    await page.reload()
    await composer.fill(SMOKE_EDIT_REQUEST)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText(SMOKE_EDIT_ANSWER).waitFor()
    await page.getByRole('list', { name: 'Files the agent edited' }).waitFor()
    await expectFile(notePath, EDITED_NOTE, 'The note after the edit')
  })

  await step('Undo in the chat restores the note', async () => {
    const edited = page.getByRole('list', { name: 'Files the agent edited' })
    await edited.getByRole('button', { name: undoEdit }).click()
    await edited.getByText('Undone', { exact: true }).waitFor()
    await expectFile(notePath, NOTE_TEXT, 'The note after Undo')
  })

  await step('the undone edit stays undone after a reload', async () => {
    await page.reload()
    await page.getByText(SMOKE_EDIT_ANSWER).waitFor()
    const edited = page.getByRole('list', { name: 'Files the agent edited' })
    await edited.getByText('Undone', { exact: true }).waitFor()
    if ((await edited.getByRole('button', { name: undoEdit }).count()) > 0) {
      throw new Error('The reloaded chat still offers Undo for an undone edit')
    }
  })

  const createdFiles = page
    .getByRole('list', { name: 'Files the agent edited' })
    .filter({ hasText: 'herons.md' })

  await step('the agent creates a note through corvus mcp', async () => {
    await composer.fill(SMOKE_CREATE_REQUEST)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText(SMOKE_CREATE_ANSWER).waitFor()
    await createdFiles.getByText('Created', { exact: true }).waitFor()
    await expectFile(createdPath, SMOKE_CREATE.content, 'The note the agent created')
  })

  await step('Undo in the chat removes the created note', async () => {
    await createdFiles
      .getByRole('button', { name: `Undo the edits to ${SMOKE_CREATE.ref}` })
      .click()
    await createdFiles.getByText('Undone', { exact: true }).waitFor()
    await waitUntil('the created note is gone', () => !existsSync(createdPath))
    await expectFile(notePath, NOTE_TEXT, 'The other note after removing the created one')
  })

  const threadId = new URL(chatUrl).hash.split('/').at(-1) ?? ''
  const pidFile = join(paths.fakeClaudeDir, HANG_PID_FILE)
  const stopped = page.getByRole('status').filter({ hasText: /^Stopped/ })

  await step('Stop ends a running answer and keeps what it said', async () => {
    await composer.fill(SMOKE_STOP_REQUEST)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText(SMOKE_STOP_PARTIAL).waitFor()
    await waitUntil('the provider CLI notes its pid', () => existsSync(pidFile))
    const pid = Number(await readFile(pidFile, 'utf8'))
    await page.getByRole('button', { name: 'Stop response' }).click()
    await stopped.waitFor()
    await waitUntil('the provider CLI has exited', () => !processAlive(pid))
    const deadline = Date.now() + STEP_TIMEOUT_MS
    for (;;) {
      const response = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}`)
      const problem = stoppedAnswerProblem(await response.json(), SMOKE_STOP_PARTIAL)
      if (problem === null) break
      if (Date.now() > deadline) throw new Error(`After Stop: ${problem}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  })

  await step('the stopped answer is still there after a reload', async () => {
    await page.reload()
    await page.getByText(SMOKE_STOP_PARTIAL).waitFor()
    await stopped.waitFor()
  })

  await step('the chat answers again after a stop', async () => {
    await composer.fill(QUESTION)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('blue and red', { exact: true }).nth(1).waitFor()
    await page.getByRole('button', { name: 'Send message' }).waitFor()
  })
}

async function main(): Promise<void> {
  if (!existsSync(distIndex)) throw new Error('No web build; run `pnpm build` first')
  const engine = process.env.E2E_BROWSER === 'firefox' ? firefox : chromium
  const artifacts = process.env.E2E_ARTIFACTS
  const root = await mkdtemp(join(tmpdir(), 'corvus-e2e-'))
  const env: NodeJS.ProcessEnv = { ...process.env, CORVUS_DATA_DIR: join(root, 'data') }
  delete env.CORVUS_NOTEBOOK
  delete env.CLAUDECODE
  const serverLog: string[] = []
  const problems: Problem[] = []
  let server: ChildProcess | undefined
  let browser: Browser | undefined
  let page: Page | undefined
  let failed = false
  try {
    await seed(root, env)
    env.PATH = `${await installFakeClaude(root)}${delimiter}${process.env.PATH ?? ''}`
    const fakeClaudeDir = join(root, 'fake-claude')
    await mkdir(fakeClaudeDir)
    env.E2E_FAKE_CLAUDE_DIR = fakeClaudeDir
    const port = await freePort()
    const base = `http://127.0.0.1:${port}`
    server = startServer(env, port, serverLog)
    await waitForServer(base, server)

    browser = await engine.launch()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(STEP_TIMEOUT_MS)
    page.on('pageerror', (err) => problems.push({ kind: 'page error', detail: err.message }))
    page.on('console', (msg) => {
      const problem = problemFromConsole(msg.type(), msg.text())
      if (problem) problems.push(problem)
    })
    page.on('response', (response) => {
      const problem = problemFromResponse(base, response.url(), response.status())
      if (problem) problems.push(problem)
    })
    page.on('requestfailed', (request) => {
      const problem = problemFromRequestFailure(base, request.url(), request.failure()?.errorText)
      if (problem) problems.push(problem)
    })

    await smoke(page, base, { folder: join(root, 'study-notes'), fakeClaudeDir })
    if (problems.length > 0) {
      throw new Error(
        `The pages worked, but reported problems:\n${problems.map((p) => `  ${p.kind}: ${p.detail}`).join('\n')}`,
      )
    }
    console.log('e2e smoke passed')
  } catch (err) {
    failed = true
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err))
    if (problems.length > 0) {
      console.error(problems.map((p) => `${p.kind}: ${p.detail}`).join('\n'))
    }
    if (artifacts) {
      await mkdir(artifacts, { recursive: true })
      await writeFile(join(artifacts, 'server.log'), serverLog.join(''))
      await page
        ?.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true })
        .catch(() => {})
    }
  } finally {
    await browser?.close().catch(() => {})
    if (server) await stopServer(server)
    await rm(root, { recursive: true, force: true })
  }
  if (failed) process.exitCode = 1
}

await main()
