import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { addBook } from './books/add.ts'
import {
  agentPass,
  proposeBookChapterSplits,
  readJobEdits,
  readJobSplits,
  splitJobChapters,
} from './books/agent.ts'
import { addAsides, listAsides, parseAsideFile, removeAside } from './books/asides.ts'
import { listBookFlags, listEdits, listOverrides } from './books/flags.ts'
import { splitBookChapter } from './books/overrides.ts'
import { createThread, getThread, listThreads, updateThread } from './chat/threads.ts'
import { runChatTurn } from './chat/turn.ts'
import { loadConfig, parsePort } from './config.ts'
import {
  copyDatabase,
  formatReport,
  loadEvalSet,
  runEvalSet,
  touchesStudyLog,
} from './evals/run.ts'
import { formatLines } from './format.ts'
import { runServe } from './http/serve.ts'
import { indexSource } from './index/indexer.ts'
import { search, shortTermsNotice } from './index/search.ts'
import { runMcpStdio } from './mcp/server.ts'
import {
  createNotebook,
  deleteNotebook,
  getNotebook,
  listNotebooks,
  renameNotebook,
} from './notebooks/notebooks.ts'
import { defaultMcpLaunch, listProviders } from './providers.ts'
import type { SourceKind, SourceRecord } from './registry.ts'
import {
  addSource,
  deleteSource,
  getSource,
  listAllSources,
  listSources,
  loadSource,
  removeSource,
} from './registry.ts'
import { booksDirFor, extractPdf, readIngestJob } from './sources/books.ts'
import { parseRef, resolveBlock } from './sources/refs.ts'
import type { Ref, Role, Source, SourceConfig } from './sources/types.ts'
import { uploadsDirFor } from './sources/uploads.ts'
import { openDb } from './store/db.ts'
import type { Watcher } from './watch/watcher.ts'
import { watchSource } from './watch/watcher.ts'

export type CliIo = {
  out: (line: string) => void
  err: (line: string) => void
  /** Ends long-running commands such as `watch`. Without it, they run until the process exits. */
  signal?: AbortSignal
  dataDir?: string
  providers?: ChatProvider[]
}

const USAGE = `Usage: corvus <command> [options] [--notebook <id>]

Commands:
  notebook list
  notebook add <name...> [--id <id>]
  notebook rename <id> <name...>
  notebook remove <id> --yes
  source add <id> <path> [--kind git|folder] [--ignore <glob>]... [--role <glob>=<role>]...
  source list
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
  providers
  eval <set.yaml> [--provider <id>] [--only <id>]... [--out <report.md>] [--keep-threads]
  mcp
  serve [--port <n>] [--host <h>] [--no-web]
  help

Commands that list, add, search or chat work in one notebook: --notebook <id>, else
CORVUS_NOTEBOOK, else the only notebook there is.`

/** Removes `--notebook <id>` (or `--notebook=<id>`) from anywhere in argv. */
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

/**
 * The notebook a command works in: the first id given, else the only notebook.
 * Throws with the notebooks to choose from when that's ambiguous.
 */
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

/** Indexes a source and describes what changed in one line. */
async function indexAndDescribe(db: DatabaseSync, source: Source): Promise<string> {
  const start = performance.now()
  const stats = await indexSource(db, source)
  const ms = Math.round(performance.now() - start)
  return `${source.id}: +${stats.added} ~${stats.updated} -${stats.removed} =${stats.unchanged} (${stats.chunks} chunks) in ${ms}ms`
}

export async function runCli(rawArgv: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  let argv: string[]
  let notebookFlag: string | undefined
  try {
    ;({ args: argv, notebook: notebookFlag } = takeNotebookFlag(rawArgv))
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 2
  }
  /** The command's notebook, or null after printing why there isn't one. */
  const notebook = (...preferred: (string | undefined)[]): string | null => {
    try {
      return resolveNotebook(db, notebookFlag, ...preferred, process.env.CORVUS_NOTEBOOK)
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return null
    }
  }

  if (argv.length === 0) {
    io.err(USAGE)
    return 2
  }

  const command = argv[0]

  if (command === 'help' || command === '--help' || command === '-h') {
    io.out(USAGE)
    return 0
  }

  if (command === 'notebook') {
    return runNotebook(argv.slice(1), db, io)
  }

  if (command === 'source') {
    const sub = argv[1]
    if (sub === 'add') {
      let parsed: ReturnType<
        typeof parseArgs<{
          options: {
            kind: { type: 'string' }
            ignore: { type: 'string'; multiple: true }
            role: { type: 'string'; multiple: true }
          }
          allowPositionals: true
        }>
      >
      try {
        parsed = parseArgs({
          args: argv.slice(2),
          options: {
            kind: { type: 'string' },
            ignore: { type: 'string', multiple: true },
            role: { type: 'string', multiple: true },
          },
          allowPositionals: true,
        })
      } catch (err) {
        io.err(err instanceof Error ? err.message : String(err))
        return 2
      }

      if (parsed.positionals.length !== 2) {
        io.err(
          'Usage: corvus source add <id> <path> [--kind git|folder] [--ignore <glob>]... [--role <glob>=<role>]...',
        )
        return 2
      }

      const id = parsed.positionals[0]
      const rawPath = parsed.positionals[1]
      if (!id || !rawPath) {
        io.err(
          'Usage: corvus source add <id> <path> [--kind git|folder] [--ignore <glob>]... [--role <glob>=<role>]...',
        )
        return 2
      }

      if (
        parsed.values.kind !== undefined &&
        parsed.values.kind !== 'git' &&
        parsed.values.kind !== 'folder'
      ) {
        io.err(`Invalid kind: ${parsed.values.kind}. Must be git or folder`)
        return 2
      }

      const rootPath = resolve(rawPath)
      const kind: SourceKind =
        (parsed.values.kind as SourceKind | undefined) ??
        (existsSync(join(rootPath, '.git')) ? 'git' : 'folder')

      const roles: { glob: string; role: Role }[] = []
      if (parsed.values.role) {
        for (const ruleStr of parsed.values.role) {
          const eqIdx = ruleStr.lastIndexOf('=')
          if (eqIdx <= 0 || eqIdx === ruleStr.length - 1) {
            io.err(`Invalid role rule "${ruleStr}". Expected <glob>=<role>`)
            return 2
          }
          const glob = ruleStr.slice(0, eqIdx)
          const role = ruleStr.slice(eqIdx + 1)
          if (role !== 'reference' && role !== 'work' && role !== 'progress') {
            io.err(`Invalid role: ${role}. Roles must be reference|work|progress`)
            return 2
          }
          roles.push({ glob, role })
        }
      }

      const config: SourceConfig = {}
      if (parsed.values.ignore && parsed.values.ignore.length > 0) {
        config.ignore = parsed.values.ignore
      }
      if (roles.length > 0) {
        config.roles = roles
      }

      const notebookId = notebook()
      if (!notebookId) return 1
      let source: Source
      try {
        source = await addSource(db, { id, notebookId, kind, rootPath, config })
      } catch (err) {
        io.err(err instanceof Error ? err.message : String(err))
        return 1
      }
      try {
        io.out(`Added ${kind} source ${id} (${rootPath})`)
        io.out(await indexAndDescribe(db, source))
      } catch (err) {
        // Don't leave a half-registered source behind (as the HTTP API does).
        removeSource(db, id)
        io.err(`Indexing failed: ${err instanceof Error ? err.message : String(err)}`)
        return 1
      }
      return 0
    }

    if (sub === 'list') {
      if (argv.length > 2) {
        io.err('Usage: corvus source list')
        return 2
      }
      const notebookId = notebook()
      if (!notebookId) return 1
      try {
        const sources = listSources(db, notebookId)
        for (const s of sources) {
          const lastIndexed = s.lastIndexedAt ?? 'never'
          io.out(`${s.id}  ${s.kind}  ${s.rootPath}  last indexed: ${lastIndexed}`)
        }
      } catch (err) {
        io.err(err instanceof Error ? err.message : String(err))
        return 1
      }
      return 0
    }

    if (sub === 'remove') {
      if (argv.length !== 3) {
        io.err('Usage: corvus source remove <id>')
        return 2
      }
      const id = argv[2]
      if (!id) {
        io.err('Usage: corvus source remove <id>')
        return 2
      }
      try {
        const dataDir = io.dataDir ?? loadConfig().dataDir
        const removed = await deleteSource(db, id, {
          uploadsDir: uploadsDirFor(dataDir),
          booksDir: booksDirFor(dataDir),
        })
        if (!removed) {
          io.err(`Unknown source: ${id}`)
          return 1
        }
      } catch (err) {
        io.err(err instanceof Error ? err.message : String(err))
        return 1
      }
      return 0
    }

    io.err(USAGE)
    return 2
  }

  if (command === 'aside') {
    const asideUsage =
      'Usage: corvus aside add <book> <file.yaml> | aside list <book> [--chapter <chNN>] | aside remove <id>'
    const sub = argv[1]
    let parsed: ReturnType<
      typeof parseArgs<{ options: { chapter: { type: 'string' } }; allowPositionals: true }>
    >
    try {
      parsed = parseArgs({
        args: argv.slice(2),
        options: { chapter: { type: 'string' } },
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }
    const [first, second] = parsed.positionals
    try {
      if (sub === 'add' && first && second && parsed.positionals.length === 2) {
        const entries = parseAsideFile(await readFile(resolve(second), 'utf8'))
        const ids = await addAsides(db, first, entries)
        io.out(
          `Added ${ids.length} aside${ids.length === 1 ? '' : 's'} to ${first}: ${ids.join(', ')}`,
        )
        return 0
      }
      if (sub === 'list' && first && parsed.positionals.length === 1) {
        const asides = await listAsides(db, first, parsed.values.chapter)
        if (asides.length === 0) io.out('No asides.')
        for (const a of asides) {
          const flags = [a.kind, a.scope, a.stale ? 'stale' : null, a.missing ? 'missing' : null]
            .filter(Boolean)
            .join(', ')
          const explorer = a.explorer ? ` · explorer ${a.explorer.title}` : ''
          io.out(`${a.id}  ${a.file}#${a.block}  ${a.title} (${flags})${explorer}`)
        }
        return 0
      }
      if (sub === 'remove' && first && parsed.positionals.length === 1) {
        if (!removeAside(db, first)) {
          io.err(`Unknown aside: ${first}`)
          return 1
        }
        io.out(`Removed aside ${first}`)
        return 0
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    io.err(asideUsage)
    return 2
  }

  if (command === 'book') {
    return runBook(argv.slice(1), db, io, notebook)
  }

  if (command === 'index') {
    let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true }>>
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    if (parsed.positionals.length > 1) {
      io.err('Usage: corvus index [<id>]')
      return 2
    }

    try {
      if (parsed.positionals.length === 1) {
        const id = parsed.positionals[0]
        if (!id) {
          io.err('Usage: corvus index [<id>]')
          return 2
        }
        io.out(await indexAndDescribe(db, await loadSource(db, id)))
      } else {
        // A chosen notebook narrows it to that notebook's sources; otherwise index them all.
        let sources: SourceRecord[]
        if (notebookFlag !== undefined || process.env.CORVUS_NOTEBOOK) {
          const notebookId = notebook()
          if (!notebookId) return 1
          sources = listSources(db, notebookId)
        } else {
          sources = listAllSources(db)
        }
        for (const record of sources) {
          io.out(await indexAndDescribe(db, await loadSource(db, record.id)))
        }
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (command === 'search') {
    let parsed: ReturnType<
      typeof parseArgs<{
        options: {
          source: { type: 'string'; multiple: true }
          role: { type: 'string'; multiple: true }
          limit: { type: 'string' }
        }
        allowPositionals: true
      }>
    >
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          source: { type: 'string', multiple: true },
          role: { type: 'string', multiple: true },
          limit: { type: 'string' },
        },
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    if (parsed.positionals.length === 0) {
      io.err('Usage: corvus search <query...> [--source <id>]... [--role <role>]... [--limit <n>]')
      return 2
    }
    const query = parsed.positionals.join(' ')

    let roles: Role[] | undefined
    if (parsed.values.role) {
      roles = []
      for (const r of parsed.values.role) {
        if (r !== 'reference' && r !== 'work' && r !== 'progress') {
          io.err(`Invalid role: ${r}. Roles must be reference|work|progress`)
          return 2
        }
        roles.push(r)
      }
    }

    let limit: number | undefined
    if (parsed.values.limit !== undefined) {
      limit = Number(parsed.values.limit)
      if (!Number.isInteger(limit) || limit <= 0) {
        io.err(`Limit must be a positive integer, got ${parsed.values.limit}`)
        return 2
      }
    }

    const notebookId = notebook()
    if (!notebookId) return 1
    try {
      const hits = search(db, query, {
        notebookId,
        sourceIds: parsed.values.source,
        roles,
        limit,
      })
      const notice = shortTermsNotice(query)
      if (notice) io.err(notice)
      if (hits.length === 0) {
        io.out('no results')
      } else {
        for (const hit of hits) {
          const headingPart = hit.heading ? `  ${hit.heading}` : ''
          io.out(`${hit.ref}  [${hit.role}]${headingPart}`)
          io.out(`  ${hit.snippet}`)
        }
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (command === 'read') {
    let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true }>>
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    if (parsed.positionals.length !== 1) {
      io.err('Usage: corvus read <ref>')
      return 2
    }

    const refStr = parsed.positionals[0]
    if (!refStr) {
      io.err('Usage: corvus read <ref>')
      return 2
    }

    let ref: Ref
    try {
      ref = parseRef(refStr)
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    try {
      const source = await loadSource(db, ref.sourceId)
      ref = await resolveBlock(source, ref)
      const fullText = await source.read(ref.path, ref.range)
      const lines =
        fullText.length === 0
          ? []
          : (fullText.endsWith('\n') ? fullText.slice(0, -1) : fullText).split('\n')
      const startLine = ref.range ? ref.range.start : 1
      if (lines.length > 400) {
        const displayed = lines.slice(0, 400).join('\n')
        const remaining = lines.length - 400
        io.out(formatLines(displayed, startLine))
        io.out(`… (${remaining} more lines; use #Lstart-end)`)
      } else {
        io.out(formatLines(fullText, startLine))
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (command === 'changes') {
    let parsed: ReturnType<
      typeof parseArgs<{
        options: {
          since: { type: 'string' }
          limit: { type: 'string' }
        }
        allowPositionals: true
      }>
    >
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          since: { type: 'string' },
          limit: { type: 'string' },
        },
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    if (parsed.positionals.length !== 1) {
      io.err('Usage: corvus changes <id> [--since <sha>] [--limit <n>]')
      return 2
    }

    const id = parsed.positionals[0]
    if (!id) {
      io.err('Usage: corvus changes <id> [--since <sha>] [--limit <n>]')
      return 2
    }

    let limit: number | undefined
    if (parsed.values.limit !== undefined) {
      limit = Number(parsed.values.limit)
      if (!Number.isInteger(limit) || limit < 0) {
        io.err(`Limit must be a non-negative integer, got ${parsed.values.limit}`)
        return 2
      }
    }

    try {
      const source = await loadSource(db, id)
      if (source.kind !== 'git' || typeof source.changesSince !== 'function') {
        throw new Error(`Source "${id}" is not a git source`)
      }
      const changes = await source.changesSince({
        sinceSha: parsed.values.since,
        limit,
      })
      io.out(`HEAD: ${changes.head ?? 'none'}`)
      for (const commit of changes.commits) {
        io.out(`${commit.sha.slice(0, 7)} ${commit.date} ${commit.subject}`)
        for (const file of commit.files) {
          const stats =
            file.added === null || file.deleted === null ? 'bin' : `+${file.added} -${file.deleted}`
          io.out(`  ${stats} ${file.path}`)
        }
      }
      io.out(changes.uncommitted.length === 0 ? 'uncommitted: none' : 'uncommitted:')
      for (const u of changes.uncommitted) {
        io.out(`  ${u.status} ${u.path}`)
      }
      if (changes.truncated) {
        io.out('(older commits not shown)')
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (command === 'watch') {
    return runWatch(argv.slice(1), db, io)
  }

  if (command === 'ask') {
    let parsed: ReturnType<
      typeof parseArgs<{
        options: {
          provider: { type: 'string' }
          model: { type: 'string' }
          effort: { type: 'string' }
          fast: { type: 'boolean' }
          thread: { type: 'string' }
        }
        allowPositionals: true
      }>
    >
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          provider: { type: 'string' },
          model: { type: 'string' },
          effort: { type: 'string' },
          fast: { type: 'boolean' },
          thread: { type: 'string' },
        },
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    if (parsed.positionals.length === 0) {
      io.err(
        'Usage: corvus ask <question...> [--provider <id>] [--model <id>] [--effort <level>] [--fast] [--thread <id>]',
      )
      return 2
    }

    const question = parsed.positionals.join(' ')

    let existingThread = null
    if (parsed.values.thread) {
      existingThread = getThread(db, parsed.values.thread)
      if (!existingThread) {
        io.err(`Unknown thread: ${parsed.values.thread}`)
        return 1
      }
    }

    let provider: ChatProvider
    try {
      provider = await resolveProvider(
        io,
        parsed.values.provider ?? existingThread?.provider ?? undefined,
      )
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }

    const switchingProvider =
      existingThread !== null &&
      existingThread.provider !== null &&
      existingThread.provider !== provider.id

    const models = await provider.listModels()
    if (parsed.values.model !== undefined && !models.some((m) => m.id === parsed.values.model)) {
      const known = models.map((m) => m.id).join(', ')
      io.err(`Invalid model "${parsed.values.model}". Available models: ${known}`)
      return 2
    }

    const effectiveModelId = switchingProvider
      ? (parsed.values.model ?? 'default')
      : (parsed.values.model ?? existingThread?.model ?? 'default')
    const effectiveModel = models.find((m) => m.id === effectiveModelId)

    if (parsed.values.effort !== undefined && parsed.values.effort !== 'default') {
      const allowedEfforts = effectiveModel?.efforts ?? []
      if (!allowedEfforts.includes(parsed.values.effort)) {
        io.err(`Invalid effort "${parsed.values.effort}" for model "${effectiveModelId}".`)
        return 2
      }
    }

    if (parsed.values.fast) {
      if (!effectiveModel?.fastMode) {
        io.err(`Model "${effectiveModelId}" does not support fast mode.`)
        return 2
      }
      const blockedReason = provider.fastModeUnavailable
        ? await provider.fastModeUnavailable()
        : null
      if (blockedReason) {
        io.err(`Fast mode is unavailable: ${blockedReason}`)
        return 2
      }
    }

    const modelOpt = parsed.values.model
    const savedModel = modelOpt === 'default' ? null : (modelOpt ?? null)
    const effortOpt = parsed.values.effort
    const savedEffort = effortOpt === 'default' ? null : (effortOpt ?? null)
    const fastOpt = parsed.values.fast

    let threadId: string
    if (existingThread) {
      threadId = existingThread.id
      const updates: Parameters<typeof updateThread>[2] = {}
      if (switchingProvider) {
        updates.provider = provider.id
        updates.providerSession = null
        updates.model = modelOpt !== undefined ? savedModel : null
        updates.effort = effortOpt !== undefined ? savedEffort : null
        updates.fastMode = fastOpt ?? false
      } else {
        if (modelOpt !== undefined) updates.model = savedModel
        if (effortOpt !== undefined) updates.effort = savedEffort
        if (fastOpt !== undefined) updates.fastMode = fastOpt
      }
      if (Object.keys(updates).length > 0) {
        updateThread(db, threadId, updates)
      }
    } else {
      const notebookId = notebook()
      if (!notebookId) return 1
      const newThread = createThread(db, {
        notebookId,
        provider: provider.id,
        model: savedModel,
        effort: savedEffort,
        fastMode: fastOpt ?? false,
      })
      threadId = newThread.id
    }

    let lineBuffer = ''
    let reportedModel: string | undefined
    try {
      const result = await runChatTurn(db, provider, threadId, question, {
        signal: io.signal,
        model: modelOpt,
        effort: effortOpt,
        fastMode: fastOpt,
        onEvent: (event: ChatEvent) => {
          if (event.type === 'model') {
            reportedModel = event.model
          } else if (event.type === 'text') {
            lineBuffer += event.text
            const lines = lineBuffer.split('\n')
            lineBuffer = lines.pop() ?? ''
            for (const l of lines) {
              io.out(l)
            }
          } else if (event.type === 'tool_call') {
            if (lineBuffer.length > 0) {
              io.out(lineBuffer)
              lineBuffer = ''
            }
            const inputStr = JSON.stringify(event.input)
            const truncated = inputStr.length > 120 ? inputStr.slice(0, 120) : inputStr
            io.out(`  → ${event.name} ${truncated}`)
          }
        },
      })

      if (lineBuffer.length > 0) {
        io.out(lineBuffer)
        lineBuffer = ''
      }

      const finalModel = reportedModel ?? result.model
      const parts = [`thread ${threadId}`]
      if (finalModel) parts.push(finalModel)
      if (result.effort && result.effort !== 'default') parts.push(result.effort)
      if (result.fastMode) parts.push('fast')
      parts.push(result.status)
      const statusLine = `[${parts.join(' · ')}]`
      io.out(statusLine)

      if (result.status !== 'completed') {
        if (result.error) {
          io.err(result.error)
        }
        return 1
      }
      return 0
    } catch (err) {
      if (lineBuffer.length > 0) {
        io.out(lineBuffer)
        lineBuffer = ''
      }
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
  }

  if (command === 'chat') {
    let parsed: ReturnType<
      typeof parseArgs<{
        options: {
          provider: { type: 'string' }
          model: { type: 'string' }
          effort: { type: 'string' }
          fast: { type: 'boolean' }
          thread: { type: 'string' }
        }
        allowPositionals: true
      }>
    >
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          provider: { type: 'string' },
          model: { type: 'string' },
          effort: { type: 'string' },
          fast: { type: 'boolean' },
          thread: { type: 'string' },
        },
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    let existingThread = null
    if (parsed.values.thread) {
      existingThread = getThread(db, parsed.values.thread)
      if (!existingThread) {
        io.err(`Unknown thread: ${parsed.values.thread}`)
        return 1
      }
    }

    let provider: ChatProvider
    try {
      provider = await resolveProvider(
        io,
        parsed.values.provider ?? existingThread?.provider ?? undefined,
      )
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }

    const switchingProvider =
      existingThread !== null &&
      existingThread.provider !== null &&
      existingThread.provider !== provider.id

    const models = await provider.listModels()
    if (parsed.values.model !== undefined && !models.some((m) => m.id === parsed.values.model)) {
      const known = models.map((m) => m.id).join(', ')
      io.err(`Invalid model "${parsed.values.model}". Available models: ${known}`)
      return 2
    }

    const effectiveModelId = switchingProvider
      ? (parsed.values.model ?? 'default')
      : (parsed.values.model ?? existingThread?.model ?? 'default')
    const effectiveModel = models.find((m) => m.id === effectiveModelId)

    if (parsed.values.effort !== undefined && parsed.values.effort !== 'default') {
      const allowedEfforts = effectiveModel?.efforts ?? []
      if (!allowedEfforts.includes(parsed.values.effort)) {
        io.err(`Invalid effort "${parsed.values.effort}" for model "${effectiveModelId}".`)
        return 2
      }
    }

    if (parsed.values.fast) {
      if (!effectiveModel?.fastMode) {
        io.err(`Model "${effectiveModelId}" does not support fast mode.`)
        return 2
      }
      const blockedReason = provider.fastModeUnavailable
        ? await provider.fastModeUnavailable()
        : null
      if (blockedReason) {
        io.err(`Fast mode is unavailable: ${blockedReason}`)
        return 2
      }
    }

    const modelOpt = parsed.values.model
    const savedModel = modelOpt === 'default' ? null : (modelOpt ?? null)
    const effortOpt = parsed.values.effort
    const savedEffort = effortOpt === 'default' ? null : (effortOpt ?? null)
    const fastOpt = parsed.values.fast

    let threadId: string
    if (existingThread) {
      threadId = existingThread.id
      const updates: Parameters<typeof updateThread>[2] = {}
      if (switchingProvider) {
        updates.provider = provider.id
        updates.providerSession = null
        updates.model = modelOpt !== undefined ? savedModel : null
        updates.effort = effortOpt !== undefined ? savedEffort : null
        updates.fastMode = fastOpt ?? false
      } else {
        if (modelOpt !== undefined) updates.model = savedModel
        if (effortOpt !== undefined) updates.effort = savedEffort
        if (fastOpt !== undefined) updates.fastMode = fastOpt
      }
      if (Object.keys(updates).length > 0) {
        updateThread(db, threadId, updates)
      }
    } else {
      const notebookId = notebook()
      if (!notebookId) return 1
      const newThread = createThread(db, {
        notebookId,
        provider: provider.id,
        model: savedModel,
        effort: savedEffort,
        fastMode: fastOpt ?? false,
      })
      threadId = newThread.id
    }

    return runInteractiveChat(db, provider, threadId, io, modelOpt, effortOpt, fastOpt)
  }

  if (command === 'threads') {
    let parsed: ReturnType<
      typeof parseArgs<{
        options: {
          limit: { type: 'string' }
        }
        allowPositionals: true
      }>
    >
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          limit: { type: 'string' },
        },
        allowPositionals: true,
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 2
    }

    if (parsed.positionals.length > 0) {
      io.err('Usage: corvus threads [--limit <n>]')
      return 2
    }

    let limit: number | undefined
    if (parsed.values.limit !== undefined) {
      limit = Number(parsed.values.limit)
      if (!Number.isInteger(limit) || limit <= 0) {
        io.err(`Limit must be a positive integer, got ${parsed.values.limit}`)
        return 2
      }
    }

    const notebookId = notebook()
    if (!notebookId) return 1
    try {
      const threads = listThreads(db, notebookId, limit)
      for (const t of threads) {
        const providerStr = t.provider ?? 'none'
        const titleStr = t.title ?? '(untitled)'
        io.out(`${t.id}  ${t.createdAt}  ${providerStr}  ${titleStr}`)
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (command === 'providers') {
    return runProviders(argv.slice(1), io)
  }

  if (command === 'eval') {
    return runEval(argv.slice(1), db, io, notebookFlag)
  }

  if (command === 'mcp') {
    if (argv.length > 1) {
      io.err('Usage: corvus mcp')
      return 2
    }
    // Set per turn by Corvus's chat turn: the thread's notebook scopes the tools.
    const notebookId = notebook(process.env.CORVUS_NOTEBOOK_ID)
    if (!notebookId) return 1
    try {
      // Set per turn by Corvus's harness providers so saved artifacts know where they came from.
      const origin = {
        threadId: process.env.CORVUS_THREAD_ID || null,
        model: process.env.CORVUS_MODEL || null,
        viewer: process.env.CORVUS_VIEWER === 'web' ? ('web' as const) : null,
        turnStartedAt: process.env.CORVUS_TURN_STARTED_AT || null,
      }
      await runMcpStdio(db, {
        notebookId,
        signal: io.signal,
        origin,
        readOnly: process.env.CORVUS_MCP_READONLY === '1',
      })
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (command === 'serve') {
    return runServeCommand(argv.slice(1), db, io)
  }

  io.err(`Unknown command: ${command}\n\n${USAGE}`)
  return 2
}

async function runNotebook(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  const [sub, ...rest] = args
  try {
    if (sub === 'list' && rest.length === 0) {
      for (const n of listNotebooks(db)) io.out(`${n.id}  ${n.name}`)
      return 0
    }
    if (sub === 'add') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { id: { type: 'string' } },
        allowPositionals: true,
      })
      if (positionals.length === 0) {
        io.err('Usage: corvus notebook add <name...> [--id <id>]')
        return 2
      }
      const created = createNotebook(db, { name: positionals.join(' '), id: values.id })
      io.out(`Added notebook ${created.id}: ${created.name}`)
      return 0
    }
    if (sub === 'rename') {
      const [id, ...name] = rest
      if (!id || name.length === 0) {
        io.err('Usage: corvus notebook rename <id> <name...>')
        return 2
      }
      if (!renameNotebook(db, id, name.join(' '))) {
        io.err(`Unknown notebook: ${id}`)
        return 1
      }
      return 0
    }
    if (sub === 'remove') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { yes: { type: 'boolean' } },
        allowPositionals: true,
      })
      const [id] = positionals
      if (!id || positionals.length !== 1) {
        io.err('Usage: corvus notebook remove <id> --yes')
        return 2
      }
      if (values.yes !== true) {
        io.err(
          `Removing ${id} deletes its chats, quizzes and decks and unregisters its sources ` +
            '(repos and folders stay on disk). Run again with --yes to do it.',
        )
        return 1
      }
      const dataDir = io.dataDir ?? loadConfig().dataDir
      const removed = await deleteNotebook(db, id, {
        uploadsDir: uploadsDirFor(dataDir),
        booksDir: booksDirFor(dataDir),
      })
      if (!removed) {
        io.err(`Unknown notebook: ${id}`)
        return 1
      }
      return 0
    }
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 1
  }
  io.err(
    'Usage: corvus notebook list | add <name...> [--id <id>] | rename <id> <name...> | remove <id> --yes',
  )
  return 2
}

async function runWatch(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  if (args.length > 1) {
    io.err(USAGE)
    return 2
  }
  const ids = args[0] ? [args[0]] : listAllSources(db).map((s) => s.id)
  if (ids.length === 0) {
    io.err('No sources registered; add one with `corvus source add`')
    return 1
  }

  const watchers: Watcher[] = []
  try {
    for (const id of ids) {
      const source = await loadSource(db, id)
      const started = Date.now()
      watchers.push(
        await watchSource(db, source, {
          onEvent: (e) => {
            if (e.type === 'ready') {
              const { added, updated, removed, chunks } = e.stats
              io.out(
                `${id}: watching (+${added} ~${updated} -${removed}, ${chunks} chunks, ready in ${Date.now() - started}ms)`,
              )
            } else if (e.type === 'indexed') {
              if (e.result !== 'unchanged') io.out(`${id}: ${e.result} ${e.path}`)
            } else {
              io.err(`${id}: error${e.path ? ` in ${e.path}` : ''}: ${e.error.message}`)
            }
          },
        }),
      )
    }
    await new Promise<void>((resolve) => {
      if (io.signal?.aborted) return resolve()
      io.signal?.addEventListener('abort', () => resolve(), { once: true })
    })
    return 0
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 1
  } finally {
    await Promise.all(watchers.map((w) => w.close()))
  }
}

function availableProviders(io: CliIo): readonly ChatProvider[] {
  if (io.providers) return io.providers
  const dataDir = io.dataDir ?? loadConfig().dataDir
  return listProviders({ mcp: defaultMcpLaunch(dataDir), workDir: join(dataDir, 'harness') })
}

async function resolveProvider(io: CliIo, preferredId?: string): Promise<ChatProvider> {
  return pickProvider(availableProviders(io), preferredId)
}

function formatModelOption(m: {
  id: string
  resolved?: string
  efforts?: string[]
  fastMode?: boolean
}): string {
  const details: string[] = []
  if (m.resolved && m.id === 'default') {
    details.push(m.resolved)
  }
  if (m.efforts && m.efforts.length > 0) {
    const effortText =
      m.efforts.length === 1
        ? `effort ${m.efforts[0]}`
        : `effort ${m.efforts[0]}..${m.efforts[m.efforts.length - 1]}`
    details.push(effortText)
  }
  if (m.fastMode) {
    details.push('fast')
  }
  return details.length > 0 ? `${m.id} (${details.join('; ')})` : m.id
}

async function runProviders(args: string[], io: CliIo): Promise<number> {
  if (args.length > 0) {
    io.err(USAGE)
    return 2
  }
  for (const provider of availableProviders(io)) {
    const { available, detail } = await provider.detect()
    const models = await provider.listModels({ probe: available })
    const modelsStr = models.map(formatModelOption).join(', ')
    io.out(
      `${provider.id}  ${available ? 'available' : 'unavailable'}  ${detail}  models: ${modelsStr}`,
    )
    if (available && provider.fastModeUnavailable) {
      const reason = await provider.fastModeUnavailable()
      if (reason) {
        io.out(`fast mode unavailable: ${reason}`)
      }
    }
  }
  return 0
}

async function runEval(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebookFlag: string | undefined,
): Promise<number> {
  let parsed: {
    values: { provider?: string; only?: string[]; out?: string; 'keep-threads'?: boolean }
    positionals: string[]
  }
  try {
    parsed = parseArgs({
      args,
      options: {
        provider: { type: 'string' },
        only: { type: 'string', multiple: true },
        out: { type: 'string' },
        'keep-threads': { type: 'boolean' },
      },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 2
  }
  const [setPath, ...extra] = parsed.positionals
  if (!setPath || extra.length > 0) {
    io.err(USAGE)
    return 2
  }
  let copyDir: string | null = null
  let evalDb = db
  try {
    const set = loadEvalSet(setPath)
    const only = parsed.values.only
    const isolated = set.questions.some((q) => (!only || only.includes(q.id)) && touchesStudyLog(q))
    let evalIo = io
    if (isolated) {
      copyDir = mkdtempSync(join(tmpdir(), 'corvus-eval-'))
      copyDatabase(db, copyDir)
      const dataDir = io.dataDir ?? loadConfig().dataDir
      // Book and upload sources read their files from the data dir, so the copy links to them.
      for (const dir of [booksDirFor(dataDir), uploadsDirFor(dataDir)]) {
        if (existsSync(dir)) symlinkSync(dir, join(copyDir, basename(dir)))
      }
      evalDb = openDb(copyDir)
      evalIo = { ...io, dataDir: copyDir }
      io.out('study log questions run on a copy of the database, removed afterwards')
    }
    const provider = await resolveProvider(evalIo, parsed.values.provider)
    const notebookId = getSource(evalDb, set.source)
      ? undefined
      : resolveNotebook(evalDb, notebookFlag, process.env.CORVUS_NOTEBOOK)
    const results = await runEvalSet(evalDb, provider, set, {
      ...(notebookId ? { notebookId } : {}),
      ...(only ? { only } : {}),
      keepThreads: parsed.values['keep-threads'] === true,
      isolated,
      onResult: (r) =>
        io.out(
          `${r.id}: ${r.verdict} (${(r.durationMs / 1000).toFixed(0)}s)${r.missing.length ? ` missing ${r.missing.join('; ')}` : ''}${r.error ? ` error: ${r.error}` : ''}`,
        ),
    })
    const report = formatReport(set, results, provider.label)
    if (parsed.values.out) {
      writeFileSync(parsed.values.out, `${report}\n`)
      io.out(`report written to ${parsed.values.out}`)
    }
    return results.some((r) => r.verdict === 'error') ? 1 : 0
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 1
  } finally {
    if (copyDir) {
      if (evalDb !== db) evalDb.close()
      rmSync(copyDir, { recursive: true, force: true })
    }
  }
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host === '127.0.0.1' || host.startsWith('127.')
}

async function runServeCommand(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  let parsed: ReturnType<
    typeof parseArgs<{
      options: {
        port: { type: 'string' }
        host: { type: 'string' }
        web: { type: 'boolean'; default: true }
      }
      allowPositionals: true
      allowNegative: true
    }>
  >
  try {
    parsed = parseArgs({
      args,
      options: {
        port: { type: 'string' },
        host: { type: 'string' },
        web: { type: 'boolean', default: true },
      },
      allowPositionals: true,
      allowNegative: true,
    })
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 2
  }

  if (parsed.positionals.length > 0) {
    io.err('Usage: corvus serve [--port <n>] [--host <h>] [--no-web]')
    return 2
  }

  const config = loadConfig()
  let port = config.port
  if (parsed.values.port !== undefined) {
    const parsedPort = parsePort(parsed.values.port)
    if (parsedPort === null) {
      io.err(`Port must be from 1 to 65535, got ${parsed.values.port}`)
      return 2
    }
    port = parsedPort
  }

  const host = parsed.values.host ?? '127.0.0.1'
  if (!isLoopback(host)) {
    io.err(`Warning: binding to non-loopback host "${host}" without authentication`)
  }

  const dataDir = io.dataDir ?? config.dataDir
  try {
    await runServe(db, {
      dataDir,
      host,
      port,
      web: parsed.values.web !== false,
      config,
      signal: io.signal,
      log: io.out,
    })
    return 0
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 1
  }
}

async function runInteractiveChat(
  db: DatabaseSync,
  provider: ChatProvider,
  threadId: string,
  io: CliIo,
  model?: string,
  effort?: string,
  fastMode?: boolean,
): Promise<number> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  let isClosed = false
  rl.on('close', () => {
    isClosed = true
  })

  let turnAbort: AbortController | null = null

  rl.on('SIGINT', () => {
    if (turnAbort) {
      turnAbort.abort()
    } else {
      rl.close()
    }
  })

  function askUser(): Promise<string | null> {
    return new Promise((resolve) => {
      if (isClosed) return resolve(null)
      const onClose = () => resolve(null)
      rl.once('close', onClose)
      rl.question('you> ', (answer) => {
        rl.removeListener('close', onClose)
        resolve(answer)
      })
    })
  }

  try {
    while (true) {
      const line = await askUser()
      if (line === null) break
      const trimmed = line.trim()
      if (trimmed === '/exit') break
      if (trimmed === '') continue

      turnAbort = new AbortController()
      try {
        let lineBuffer = ''
        let reportedModel: string | undefined
        const result = await runChatTurn(db, provider, threadId, trimmed, {
          signal: turnAbort.signal,
          model,
          effort,
          fastMode,
          onEvent: (event: ChatEvent) => {
            if (event.type === 'model') {
              reportedModel = event.model
            } else if (event.type === 'text') {
              lineBuffer += event.text
              const lines = lineBuffer.split('\n')
              lineBuffer = lines.pop() ?? ''
              for (const l of lines) {
                io.out(l)
              }
            } else if (event.type === 'tool_call') {
              if (lineBuffer.length > 0) {
                io.out(lineBuffer)
                lineBuffer = ''
              }
              const inputStr = JSON.stringify(event.input)
              const truncated = inputStr.length > 120 ? inputStr.slice(0, 120) : inputStr
              io.out(`  → ${event.name} ${truncated}`)
            }
          },
        })
        if (lineBuffer.length > 0) {
          io.out(lineBuffer)
          lineBuffer = ''
        }
        const finalModel = reportedModel ?? result.model
        const parts = [`thread ${threadId}`]
        if (finalModel) parts.push(finalModel)
        if (result.effort && result.effort !== 'default') parts.push(result.effort)
        if (result.fastMode) parts.push('fast')
        parts.push(result.status)
        const statusLine = `[${parts.join(' · ')}]`
        io.out(statusLine)
        if (result.status !== 'completed' && result.error) {
          io.err(result.error)
        }
      } catch (err) {
        io.err(err instanceof Error ? err.message : String(err))
      } finally {
        turnAbort = null
      }
    }
  } finally {
    rl.close()
  }

  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let config: ReturnType<typeof loadConfig>
  try {
    config = loadConfig()
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(2)
  }
  const db = openDb(config.dataDir)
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

const BOOK_USAGE = `Usage: corvus book extract <file.pdf> [--pages <a-b>] [--chapter <NN>] [--title <t>]
              [--agent <provider>[:<model>]] [--agent-pages flagged|all] [--book <id>]
       corvus book add <id> (<folder> | --job <job>) --chapter <NN> [--title <t>] [--author <a>] [--replace]
       corvus book split <id> --chapter <NN> [--provider <provider>[:<model>]] [--dry-run] [--reset]
       corvus book flags <id> [--chapter <chNN>] [--all]
       corvus book edits <id> [--chapter <chNN>] [--refused]`

async function runBook(
  argv: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: (...preferred: (string | undefined)[]) => string | null,
): Promise<number> {
  const sub = argv[0]
  const options = {
    chapter: { type: 'string' },
    title: { type: 'string' },
    author: { type: 'string' },
    replace: { type: 'boolean' },
    job: { type: 'string' },
    pages: { type: 'string' },
    all: { type: 'boolean' },
    agent: { type: 'string' },
    'agent-pages': { type: 'string' },
    book: { type: 'string' },
    refused: { type: 'boolean' },
    provider: { type: 'string' },
    'dry-run': { type: 'boolean' },
    reset: { type: 'boolean' },
  } as const
  let parsed: ReturnType<typeof parseArgs<{ options: typeof options; allowPositionals: true }>>
  try {
    parsed = parseArgs({ args: argv.slice(1), options, allowPositionals: true })
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    return 2
  }
  const { values, positionals } = parsed
  const dataDir = (): string => io.dataDir ?? loadConfig().dataDir

  if (sub === 'extract') {
    const [pdf] = positionals
    if (positionals.length !== 1 || !pdf) {
      io.err(BOOK_USAGE)
      return 2
    }
    if (values.pages && !/^\d+-\d+$/.test(values.pages)) {
      io.err('--pages is a range of PDF pages, e.g. 12-40')
      return 2
    }
    try {
      const { job, summary } = await extractPdf({
        dataDir: dataDir(),
        pdf,
        pages: values.pages,
        chapter: values.chapter,
        title: values.title,
      })
      io.out(
        `Extracted ${summary.pages} pages of ${job.pdf.file} in ${summary.seconds}s: ` +
          `${summary.flags} flag${summary.flags === 1 ? '' : 's'} (${job.folder})`,
      )
      for (const c of summary.chapters) {
        io.out(`  ${c.number}  ${c.title}: ${c.blocks} blocks, ${c.figures} figures`)
      }
      if (values.agent) {
        const [providerId = '', model] = values.agent.split(':')
        const provider = await resolveProvider(io, providerId)
        if (!provider.complete) throw new Error(`${provider.label} can't take page images`)
        const pages = values['agent-pages'] === 'all' ? 'all' : 'flagged'
        const recorded = values.book
          ? listEdits(db, values.book).filter((e) => e.status === 'accepted')
          : []
        const pass = await agentPass({
          job,
          provider,
          model,
          pages,
          recorded,
          fixed: values.book ? listOverrides(db, values.book) : [],
          onPage: (done, total) => io.err(`  agent: page ${done} of ${total}`),
        })
        io.out(
          `Agent pass (${provider.label}${model ? `, ${model}` : ''}, ${pages} pages): ` +
            `${pass.pages} pages, ${pass.accepted} edited, ${pass.unchanged} unchanged, ` +
            `${pass.refused.length} refused, $${pass.costUsd.toFixed(2)}`,
        )
        for (const r of pass.refused) io.out(`  refused ${r.chapter} p${r.pdfPage}: ${r.reason}`)
        const splitPass = await splitJobChapters({ job, provider, model })
        if (splitPass.chapters.size > 0) {
          for (const [ch, splits] of splitPass.chapters) {
            io.out(`  proposed ${splits.length} sections for ${ch}`)
          }
        }
      }
      io.out(`Add a chapter with: corvus book add <id> --job ${job.id} --chapter <NN>`)
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (sub === 'add') {
    const [id, folder] = positionals
    const chapter = values.chapter
    const fromJob = values.job !== undefined
    if (!id || !chapter || positionals.length !== (fromJob ? 1 : 2) || (!fromJob && !folder)) {
      io.err(BOOK_USAGE)
      return 2
    }
    const notebookId = notebook()
    if (!notebookId) return 1
    try {
      const job = values.job ? await readIngestJob(dataDir(), values.job) : null
      const jobSplits = job ? await readJobSplits(job) : null
      const result = await addBook(db, {
        id,
        notebookId,
        folder: job ? job.folder : resolve(folder ?? ''),
        chapter,
        title: values.title,
        author: values.author,
        booksDir: booksDirFor(dataDir()),
        replace: values.replace === true,
        pdf: job?.pdf,
        edits: job ? await readJobEdits(job) : undefined,
        splits: jobSplits?.get(`ch${chapter}`),
      })
      const kept = result.replaced ? `, ${result.kept} of ${result.oldBlocks} block ids kept` : ''
      const { open, settled } = result.flags
      const flags =
        open + settled > 0
          ? `, ${open} open flag${open === 1 ? '' : 's'}${settled ? ` (${settled} settled before)` : ''}`
          : ''
      const { applied, missed } = result.overrides
      const fixes =
        (applied + missed > 0
          ? `, ${applied} fix${applied === 1 ? '' : 'es'} replayed${missed ? ` (${missed} no longer match)` : ''}`
          : '') +
        (result.agentEdits > 0
          ? `, ${result.agentEdits} agent edit${result.agentEdits === 1 ? '' : 's'} replayed`
          : '')
      io.out(
        `${result.replaced ? 'Replaced' : 'Added'} ${result.chapter} in book ${result.id}: ` +
          `${result.sections} sections, ${result.blocks} blocks${kept}, ` +
          `${result.figures} figures${flags}${fixes}, ${result.index.chunks} chunks indexed (${result.root})`,
      )
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (sub === 'split') {
    const [id] = positionals
    const chapter = values.chapter
    if (positionals.length !== 1 || !id || !chapter) {
      io.err(BOOK_USAGE)
      return 2
    }
    try {
      if (values.reset) {
        const result = await splitBookChapter(db, {
          bookId: id,
          chapter,
          splits: [],
          booksDir: booksDirFor(dataDir()),
        })
        io.out(`Reset ${result.chapter} in book ${id} to ${result.sections.length} section`)
        return 0
      }
      const [providerId, model] = values.provider
        ? values.provider.split(':')
        : [undefined, undefined]
      const provider = await resolveProvider(io, providerId)
      const proposal = await proposeBookChapterSplits(db, {
        bookId: id,
        chapter,
        provider,
        model,
      })
      if (proposal.splits.length < 2) {
        io.out(
          `No section splits proposed for ${chapter.startsWith('ch') ? chapter : `ch${chapter}`}`,
        )
        return 0
      }
      if (values['dry-run']) {
        io.out(`Proposed ${proposal.splits.length} sections:`)
        for (const [i, s] of proposal.splits.entries()) {
          io.out(`  ${i + 1}. ${s.block}  ${s.title}`)
        }
        return 0
      }
      const result = await splitBookChapter(db, {
        bookId: id,
        chapter,
        splits: proposal.splits,
        booksDir: booksDirFor(dataDir()),
      })
      io.out(`Split ${result.chapter} in book ${id} into ${result.sections.length} sections:`)
      for (const [i, s] of result.sections.entries()) {
        io.out(`  ${i + 1}. ${s.file}  ${s.title}`)
      }
    } catch (err) {
      io.err(err instanceof Error ? err.message : String(err))
      return 1
    }
    return 0
  }

  if (sub === 'flags') {
    const [id] = positionals
    if (positionals.length !== 1 || !id) {
      io.err(BOOK_USAGE)
      return 2
    }
    const flags = listBookFlags(db, id, { chapter: values.chapter }).filter(
      (f) => values.all === true || f.status === 'open',
    )
    for (const f of flags) {
      const status = f.status === 'open' ? '' : ` [${f.status}]`
      io.out(
        `${f.id}  ${f.chapter} p${f.pdfPage}  ${f.blockId ?? '-'}  ${f.kind}: ${f.reason}${status}`,
      )
    }
    if (flags.length === 0) io.out('No open flags')
    return 0
  }

  if (sub === 'edits') {
    const [id] = positionals
    if (positionals.length !== 1 || !id) {
      io.err(BOOK_USAGE)
      return 2
    }
    const edits = listEdits(db, id, values.chapter).filter(
      (e) => values.refused !== true || e.status === 'refused',
    )
    for (const e of edits) {
      const by = `${e.provider}${e.model ? ` ${e.model}` : ''}`
      io.out(
        `${e.chapter} p${e.pdfPage}  ${e.status}  ${by}  ${e.at.slice(0, 10)}${e.reason ? `: ${e.reason}` : ''}`,
      )
    }
    if (edits.length === 0) io.out('No agent edits')
    return 0
  }

  io.err(BOOK_USAGE)
  return 2
}
