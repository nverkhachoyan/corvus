import { enableCompileCache } from 'node:module'
import type { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { describeBuild } from '@corvus/shared/build'
import { readServerBuild } from './build.ts'
import {
  type CliIo,
  errorMessage,
  type NotebookResolver,
  resolveNotebook,
  takeNotebookFlag,
  USAGE,
} from './cli/args.ts'
import { loadConfig, loadDotEnv } from './config.ts'
import { openDb } from './store/db.ts'

type DatabaseCommandContext = {
  db: DatabaseSync
  io: CliIo
  notebook: NotebookResolver
  notebookFlag: string | undefined
}

// Each command loads its module when it runs: every agent turn spawns `corvus mcp`, which would
// otherwise wait on the web server, providers and book ingest (cli-startup.test.ts checks).
const DATABASE_COMMANDS: Record<
  string,
  (args: string[], ctx: DatabaseCommandContext) => Promise<number>
> = {
  notebook: async (args, { db, io }) =>
    (await import('./cli/notebooks.ts')).runNotebook(args, db, io),
  source: async (args, { db, io, notebook }) =>
    (await import('./cli/sources.ts')).runSource(args, db, io, notebook),
  aside: async (args, { db, io }) => (await import('./cli/books.ts')).runAside(args, db, io),
  book: async (args, { db, io, notebook }) =>
    (await import('./cli/books.ts')).runBook(args, db, io, notebook),
  index: async (args, { db, io, notebook, notebookFlag }) =>
    (await import('./cli/sources.ts')).runIndex(args, db, io, notebook, notebookFlag),
  search: async (args, { db, io, notebook }) =>
    (await import('./cli/sources.ts')).runSearch(args, db, io, notebook),
  read: async (args, { db, io }) => (await import('./cli/sources.ts')).runRead(args, db, io),
  changes: async (args, { db, io }) => (await import('./cli/sources.ts')).runChanges(args, db, io),
  watch: async (args, { db, io }) => (await import('./cli/sources.ts')).runWatch(args, db, io),
  ask: async (args, { db, io, notebook }) =>
    (await import('./cli/chat.ts')).runAsk(args, db, io, notebook),
  chat: async (args, { db, io, notebook }) =>
    (await import('./cli/chat.ts')).runChat(args, db, io, notebook),
  threads: async (args, { db, io, notebook }) =>
    (await import('./cli/chat.ts')).runThreads(args, db, io, notebook),
  cards: async (args, { db, io, notebook }) =>
    (await import('./cli/review.ts')).runCards(args, db, io, notebook),
  quiz: async (args, { db, io, notebook }) =>
    (await import('./cli/review.ts')).runQuiz(args, db, io, notebook),
  eval: async (args, { db, io, notebookFlag }) =>
    (await import('./cli/eval.ts')).runEval(args, db, io, notebookFlag),
  mcp: async (args, { db, io, notebook }) =>
    (await import('./cli/mcp.ts')).runMcp(args, db, io, notebook),
  serve: async (args, { db, io }) => (await import('./cli/serve.ts')).runServeCommand(args, db, io),
}

function databaseCommand(command: string) {
  return Object.hasOwn(DATABASE_COMMANDS, command) ? DATABASE_COMMANDS[command] : undefined
}

/**
 * Answers the commands that need no database connection (help, version, providers, db, usage
 * errors), or returns null so the caller opens it: these must still work when it can't be opened.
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
    const build = await readServerBuild()
    io.out(describeBuild(build.version, build.commit))
    return 0
  }
  if (command === 'providers') return (await import('./cli/chat.ts')).runProviders(rest, io)
  if (command === 'db') return (await import('./cli/db.ts')).runDb(rest, io)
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
  enableCompileCache()
  loadDotEnv()
  const stop = new AbortController()
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())
  const io: CliIo = {
    out: (line: string) => console.log(line),
    err: (line: string) => console.error(line),
    signal: stop.signal,
    crashes: process,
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
      db = openDb(config.dataDir, (saved) =>
        console.error(`Upgrading the database; a copy from before the upgrade is in ${saved}`),
      )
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
