import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { formatLines } from '../format.ts'
import { indexSource } from '../index/indexer.ts'
import { search, shortTermsNotice } from '../index/search.ts'
import type { SourceKind, SourceRecord } from '../registry.ts'
import {
  addSource,
  deleteSource,
  listAllSources,
  listSources,
  loadSource,
  removeSource,
} from '../registry.ts'
import { addRemoteSource, pullRemoteSource } from '../remotes.ts'
import { booksDirFor } from '../sources/books.ts'
import { readManifest } from '../sources/manifest.ts'
import { parseRef, resolveBlock } from '../sources/refs.ts'
import { reposDirFor } from '../sources/remote.ts'
import type { Ref, Role, Source, SourceConfig } from '../sources/types.ts'
import { uploadsDirFor } from '../sources/uploads.ts'
import type { Watcher } from '../watch/watcher.ts'
import { watchSource } from '../watch/watcher.ts'
import { type CliIo, errorMessage, type NotebookResolver, resolveDataDir, USAGE } from './args.ts'

async function indexAndDescribe(db: DatabaseSync, source: Source): Promise<string> {
  const start = performance.now()
  const stats = await indexSource(db, source)
  const ms = Math.round(performance.now() - start)
  return `${source.id}: +${stats.added} ~${stats.updated} -${stats.removed} =${stats.unchanged} (${stats.chunks} chunks) in ${ms}ms`
}

async function runSourceAdd(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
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
      args,
      options: {
        kind: { type: 'string' },
        ignore: { type: 'string', multiple: true },
        role: { type: 'string', multiple: true },
      },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }

  const [id, rawPath] = parsed.positionals
  if (parsed.positionals.length !== 2 || !id || !rawPath) {
    io.err(
      'Usage: corvus source add <id> <path|https-url> [--kind git|folder] [--ignore <glob>]... [--role <glob>=<role>]...',
    )
    return 2
  }

  let explicitKind: SourceKind | undefined
  if (parsed.values.kind !== undefined) {
    if (parsed.values.kind !== 'git' && parsed.values.kind !== 'folder') {
      io.err(`Invalid kind: ${parsed.values.kind}. Must be git or folder`)
      return 2
    }
    explicitKind = parsed.values.kind
  }

  const cloning = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawPath)
  if (cloning && explicitKind === 'folder') {
    io.err('A repository address is cloned as a git source; leave out --kind folder')
    return 2
  }
  const rootPath = cloning ? rawPath : resolve(rawPath)
  const kind: SourceKind = cloning
    ? 'git'
    : (explicitKind ?? (existsSync(join(rootPath, '.git')) ? 'git' : 'folder'))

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
    source = cloning
      ? await addRemoteSource(db, {
          id,
          notebookId,
          url: rawPath,
          reposDir: reposDirFor(resolveDataDir(io)),
          config,
        })
      : await addSource(db, { id, notebookId, kind, rootPath, config })
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  try {
    io.out(
      cloning
        ? `Cloned ${rawPath} as git source ${id}; \`corvus serve\` pulls it every hour`
        : `Added ${kind} source ${id} (${rootPath})`,
    )
    const manifest = await readManifest(source.root).catch(() => null)
    if (manifest?.error) io.err(manifest.error)
    else if (manifest) io.out(`Using ${manifest.path} from the source`)
    io.out(await indexAndDescribe(db, source))
  } catch (err) {
    // Don't leave a half-registered source behind (matches the HTTP API).
    if (cloning) await deleteSource(db, id, ownedDirs(io)).catch(() => false)
    else removeSource(db, id)
    io.err(`Indexing failed: ${errorMessage(err)}`)
    return 1
  }
  return 0
}

function runSourceList(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): number {
  if (args.length > 0) {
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
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

function ownedDirs(io: CliIo): { uploadsDir: string; booksDir: string } {
  const dataDir = resolveDataDir(io)
  return { uploadsDir: uploadsDirFor(dataDir), booksDir: booksDirFor(dataDir) }
}

async function runSourcePull(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  const [id] = args
  if (args.length !== 1 || !id) {
    io.err('Usage: corvus source pull <id>')
    return 2
  }
  try {
    const result = await pullRemoteSource(db, id)
    if (!result.changed) {
      io.out(`${id} is up to date`)
      return 0
    }
    const index = result.index
    io.out(
      `Pulled ${id} to ${result.head?.slice(0, 7) ?? 'its new head'}` +
        (index ? `: +${index.added} ~${index.updated} -${index.removed}` : ''),
    )
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

async function runSourceRemove(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  const [id] = args
  if (args.length !== 1 || !id) {
    io.err('Usage: corvus source remove <id>')
    return 2
  }
  try {
    const removed = await deleteSource(db, id, ownedDirs(io))
    if (!removed) {
      io.err(`Unknown source: ${id}`)
      return 1
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

export async function runSource(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  const [sub, ...rest] = args
  if (sub === 'add') return runSourceAdd(rest, db, io, notebook)
  if (sub === 'list') return runSourceList(rest, db, io, notebook)
  if (sub === 'remove') return runSourceRemove(rest, db, io)
  if (sub === 'pull') return runSourcePull(rest, db, io)
  io.err(USAGE)
  return 2
}

export async function runIndex(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
  notebookFlag: string | undefined,
): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true }>>
  try {
    parsed = parseArgs({ args, allowPositionals: true })
  } catch (err) {
    io.err(errorMessage(err))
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
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

export function runSearch(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): number {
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
      args,
      options: {
        source: { type: 'string', multiple: true },
        role: { type: 'string', multiple: true },
        limit: { type: 'string' },
      },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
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
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

export async function runRead(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true }>>
  try {
    parsed = parseArgs({ args, allowPositionals: true })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }

  const [refStr] = parsed.positionals
  if (parsed.positionals.length !== 1 || !refStr) {
    io.err('Usage: corvus read <ref>')
    return 2
  }

  let ref: Ref
  try {
    ref = parseRef(refStr)
  } catch (err) {
    io.err(errorMessage(err))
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
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

export async function runChanges(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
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
      args,
      options: {
        since: { type: 'string' },
        limit: { type: 'string' },
      },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }

  const [id] = parsed.positionals
  if (parsed.positionals.length !== 1 || !id) {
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
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

export async function runWatch(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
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
    io.err(errorMessage(err))
    return 1
  } finally {
    await Promise.all(watchers.map((w) => w.close()))
  }
}
