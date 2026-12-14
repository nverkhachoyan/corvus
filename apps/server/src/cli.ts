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
import { loadConfig, loadDotEnv } from './config.ts'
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

type DatabaseCommandContext = {
  db: DatabaseSync
  io: CliIo
  notebook: NotebookResolver
  notebookFlag: string | undefined
}

const DATABASE_COMMANDS: Record<
  string,
  (args: string[], ctx: DatabaseCommandContext) => number | Promise<number>
> = {
  notebook: (args, { db, io }) => runNotebook(args, db, io),
  source: (args, { db, io, notebook }) => runSource(args, db, io, notebook),
  aside: (args, { db, io }) => runAside(args, db, io),
  book: (args, { db, io, notebook }) => runBook(args, db, io, notebook),
  index: (args, { db, io, notebook, notebookFlag }) =>
    runIndex(args, db, io, notebook, notebookFlag),
  search: (args, { db, io, notebook }) => runSearch(args, db, io, notebook),
  read: (args, { db, io }) => runRead(args, db, io),
  changes: (args, { db, io }) => runChanges(args, db, io),
  watch: (args, { db, io }) => runWatch(args, db, io),
  ask: (args, { db, io, notebook }) => runAsk(args, db, io, notebook),
  chat: (args, { db, io, notebook }) => runChat(args, db, io, notebook),
  threads: (args, { db, io, notebook }) => runThreads(args, db, io, notebook),
  eval: (args, { db, io, notebookFlag }) => runEval(args, db, io, notebookFlag),
  mcp: (args, { db, io, notebook }) => runMcp(args, db, io, notebook),
  serve: (args, { db, io }) => runServeCommand(args, db, io),
}

function databaseCommand(command: string) {
  return Object.hasOwn(DATABASE_COMMANDS, command) ? DATABASE_COMMANDS[command] : undefined
}

/**
 * Answers the commands that need no database (help, version, providers, usage errors), or
 * returns null so the caller opens it: these must still work when it can't be opened.
 */
export async function runCliWithoutDatabase(rawArgv: string[], io: CliIo): Promise<number | null> {
  let argv: string[]
  try {
    argv = takeNotebookFlag(rawArgv).args
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  const [command, ...rest] = argv
  if (command === undefined) {
    io.err(USAGE)
    return 2
  }
  if (command === 'help' || command === '--help' || command === '-h') {
    io.out(USAGE)
    return 0
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    io.out(readPackageVersion())
    return 0
  }
  if (command === 'providers') return runProviders(rest, io)
  if (databaseCommand(command)) return null
  io.err(`Unknown command: ${command}\n\n${USAGE}`)
  return 2
}

export async function runCli(rawArgv: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  const withoutDatabase = await runCliWithoutDatabase(rawArgv, io)
  if (withoutDatabase !== null) return withoutDatabase

  const { args: argv, notebook: notebookFlag } = takeNotebookFlag(rawArgv)
  const notebook: NotebookResolver = (...preferred) => {
    try {
      return resolveNotebook(db, notebookFlag, ...preferred, process.env.CORVUS_NOTEBOOK)
    } catch (err) {
      io.err(errorMessage(err))
      return null
    }
  }

  const [command = '', ...rest] = argv
  const run = databaseCommand(command)
  if (!run) throw new Error(`Unknown command: ${command}`)
  return run(rest, { db, io, notebook, notebookFlag })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnv()
  const stop = new AbortController()
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())
  const io: CliIo = {
    out: (line: string) => console.log(line),
    err: (line: string) => console.error(line),
    signal: stop.signal,
  }
  const argv = process.argv.slice(2)
  const withoutDatabase = await runCliWithoutDatabase(argv, io)
  if (withoutDatabase !== null) {
    process.exitCode = withoutDatabase
  } else {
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
    try {
      process.exitCode = await runCli(argv, db, io)
    } finally {
      db.close()
    }
  }
}
