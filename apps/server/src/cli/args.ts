import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider } from '@corvus/provider-core/types'
import { loadConfig } from '../config.ts'
import { getNotebook, listNotebooks } from '../notebooks/notebooks.ts'
import type { CrashHost } from './crash-guard.ts'

export type CliIo = {
  out: (line: string) => void
  err: (line: string) => void
  // Ends long-running commands such as `watch`; otherwise they run until exit.
  signal?: AbortSignal
  // Answers for `cards` and `quiz`, one per line; stdin when unset.
  input?: AsyncIterable<string>
  dataDir?: string
  providers?: ChatProvider[]
  // Set only by the real CLI process, so `serve` can guard against crashes.
  crashes?: CrashHost
}

export type NotebookResolver = (...preferred: (string | undefined)[]) => string | null

export const USAGE = `Usage: corvus <command> [options] [--notebook <id>]

Commands:
  notebook list
  notebook add <name...> [--id <id>]
  notebook rename <id> <name...>
  notebook remove <id> --yes
  source add <id> <path|https-url> [--kind git|folder] [--ignore <glob>]... [--role <glob>=<role>]...
  source list
  source pull <id>
  source remove <id>
  book extract <file.pdf> [--pages <a-b>] [--chapter <NN>] [--title <t>]
               [--agent <provider>[:<model>]] [--agent-pages flagged|all] [--book <id>]
  book add <id> (<folder> | --job <job>) --chapter <NN> [--title <t>] [--author <a>] [--replace]
  book split <id> --chapter <NN> [--provider <provider>[:<model>]] [--dry-run] [--reset]
  book flags <id> [--chapter <chNN>] [--all]
  book edits <id> [--chapter <chNN>] [--refused]
  aside add <book> <file.yaml>
  aside list <book> [--chapter <chNN>]
  aside remove <id>
  index [<id>]                      (no id: every notebook's sources, or one with --notebook)
  search <query...> [--source <id>]... [--role <role>]... [--limit <n>]
  read <ref>
  changes <id> [--since <sha>] [--limit <n>]
  watch [<id>]
  ask <question...> [--provider <id>] [--model <id>] [--effort <level>] [--fast] [--thread <id>]
  chat [--provider <id>] [--model <id>] [--effort <level>] [--fast] [--thread <id>]
  threads [--limit <n>]
  cards [<deck>]                    (no deck: everything due in the notebook)
  quiz [<quiz>]                     (no quiz: list the notebook's quizzes)
  providers
  db backup [--to <file>]           (a copy of the database, safe while Corvus runs)
  db backups                        (the copies in <data dir>/backups, newest first)
  db restore <file> --yes           (with every other corvus process stopped)
  eval <set.yaml> [--provider <id>] [--only <id>]... [--out <report.md>] [--keep-threads]
  mcp
  serve [--port <n>] [--host <h>] [--no-web]
  version
  help

Commands that list, add, search or chat work in one notebook: --notebook <id>, else
CORVUS_NOTEBOOK, else the only notebook there is.`

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function resolveDataDir(io: CliIo): string {
  return io.dataDir ?? loadConfig().dataDir
}

export function takeNotebookFlag(argv: readonly string[]): {
  args: string[]
  notebook: string | undefined
} {
  const args: string[] = []
  let notebook: string | undefined
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? ''
    if (arg === '--notebook') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error('--notebook needs a notebook id')
      }
      notebook = value
      i += 1
    } else if (arg.startsWith('--notebook=')) {
      notebook = arg.slice('--notebook='.length)
    } else {
      args.push(arg)
    }
  }
  return { args, notebook }
}

export function resolveNotebook(db: DatabaseSync, ...candidates: (string | undefined)[]): string {
  const given = candidates.find((c) => c !== undefined && c !== '')
  if (given !== undefined) {
    if (!getNotebook(db, given)) throw new Error(`Unknown notebook: ${given}`)
    return given
  }
  const notebooks = listNotebooks(db)
  const only = notebooks.length === 1 ? notebooks[0] : undefined
  if (only) return only.id
  if (notebooks.length === 0) {
    throw new Error('No notebooks yet; create one with `corvus notebook add <name>`')
  }
  const names = notebooks.map((n) => `  ${n.id}  ${n.name}`).join('\n')
  throw new Error(`Choose a notebook with --notebook <id> or CORVUS_NOTEBOOK:\n${names}`)
}
