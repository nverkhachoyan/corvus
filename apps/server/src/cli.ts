import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import {
  type CliIo,
  errorMessage,
  type NotebookResolver,
  resolveNotebook,
  takeNotebookFlag,
  USAGE,
} from './cli/args.ts'
import { runAside, runBook } from './cli/books.ts'
import { runAsk, runChat, runProviders, runThreads } from './cli/chat.ts'
import { runEval } from './cli/eval.ts'
import { runNotebook } from './cli/notebooks.ts'
import { runMcp, runServeCommand } from './cli/serve.ts'
import { runChanges, runIndex, runRead, runSearch, runSource, runWatch } from './cli/sources.ts'
import { loadConfig } from './config.ts'
import { openDb } from './store/db.ts'

function readPackageVersion(): string {
  const pkgPath = new URL('../../../package.json', import.meta.url)
  const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'))
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string'
  ) {
    return parsed.version
  }
  return '0.0.0'
}

export async function runCli(rawArgv: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  let argv: string[]
  let notebookFlag: string | undefined
  try {
    ;({ args: argv, notebook: notebookFlag } = takeNotebookFlag(rawArgv))
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  const notebook: NotebookResolver = (...preferred) => {
    try {
      return resolveNotebook(db, notebookFlag, ...preferred, process.env.CORVUS_NOTEBOOK)
    } catch (err) {
      io.err(errorMessage(err))
      return null
    }
  }

  if (argv.length === 0) {
    io.err(USAGE)
    return 2
  }

  const [command, ...rest] = argv

  if (command === 'help' || command === '--help' || command === '-h') {
    io.out(USAGE)
    return 0
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    io.out(readPackageVersion())
    return 0
  }
  if (command === 'notebook') return runNotebook(rest, db, io)
  if (command === 'source') return runSource(rest, db, io, notebook)
  if (command === 'aside') return runAside(rest, db, io)
  if (command === 'book') return runBook(rest, db, io, notebook)
  if (command === 'index') return runIndex(rest, db, io, notebook, notebookFlag)
  if (command === 'search') return runSearch(rest, db, io, notebook)
  if (command === 'read') return runRead(rest, db, io)
  if (command === 'changes') return runChanges(rest, db, io)
  if (command === 'watch') return runWatch(rest, db, io)
  if (command === 'ask') return runAsk(rest, db, io, notebook)
  if (command === 'chat') return runChat(rest, db, io, notebook)
  if (command === 'threads') return runThreads(rest, db, io, notebook)
  if (command === 'providers') return runProviders(rest, io)
  if (command === 'eval') return runEval(rest, db, io, notebookFlag)
  if (command === 'mcp') return runMcp(rest, db, io, notebook)
  if (command === 'serve') return runServeCommand(rest, db, io)

  io.err(`Unknown command: ${command}\n\n${USAGE}`)
  return 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let config: ReturnType<typeof loadConfig>
  try {
    config = loadConfig()
  } catch (err) {
    console.error(errorMessage(err))
    process.exit(2)
  }
  let db: DatabaseSync
  try {
    db = openDb(config.dataDir)
  } catch (err) {
    console.error(`Can't open the database in ${config.dataDir}: ${errorMessage(err)}`)
    process.exit(1)
  }
  const stop = new AbortController()
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())
  const io: CliIo = {
    out: (line: string) => console.log(line),
    err: (line: string) => console.error(line),
    signal: stop.signal,
  }
  try {
    const code = await runCli(process.argv.slice(2), db, io)
    process.exitCode = code
  } finally {
    db.close()
  }
}
