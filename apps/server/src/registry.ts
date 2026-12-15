import { statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { withSourceLock } from './source-lock.ts'
import { createBookSource, removeBook } from './sources/books.ts'
import { createFolderSource } from './sources/folder.ts'
import { createGitSource } from './sources/git.ts'
import { applyManifest, readManifest } from './sources/manifest.ts'
import { enclosingDataDir } from './sources/paths.ts'
import { removeClone } from './sources/remote.ts'
import type { Role, Source, SourceConfig } from './sources/types.ts'
import { createFileSource, removeUpload } from './sources/uploads.ts'

export type SourceKind = 'git' | 'folder' | 'file' | 'book'

/** Corvus's own folders that some sources live in. */
export type OwnedDirs = { uploadsDir: string; booksDir: string }

export type SourceRecord = {
  id: string
  notebookId: string
  kind: SourceKind
  rootPath: string
  config: SourceConfig
  lastIndexedAt: string | null
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const ROLES: readonly Role[] = ['reference', 'work', 'progress']

/** Registers a source. Validates it by opening it, so a bad path or non-repo fails here. */
export async function addSource(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    kind: SourceKind
    rootPath: string
    config?: SourceConfig
  },
): Promise<Source> {
  assertNewSourceId(db, input.id, input.notebookId)
  const config = input.config ?? {}
  let isDir = false
  try {
    isDir = statSync(input.rootPath).isDirectory()
  } catch {
    throw new Error(`Path does not exist: ${input.rootPath}`)
  }
  if (!isDir) {
    throw new Error(`Not a directory: ${input.rootPath}`)
  }
  if ((input.kind === 'git' || input.kind === 'folder') && config.remote === undefined) {
    const dataDir = enclosingDataDir(input.rootPath)
    if (dataDir !== null) {
      throw new Error(
        `${input.rootPath} is inside Corvus's data directory (${dataDir}); add a folder outside it`,
      )
    }
  }
  const source = await openSource(db, input.id, input.kind, input.rootPath, config)
  db.prepare(
    'INSERT INTO sources (id, notebook_id, kind, root_path, config_json) VALUES (?, ?, ?, ?, ?)',
  ).run(source.id, input.notebookId, source.kind, source.root, JSON.stringify(config))
  return source
}

/**
 * Source ids are global, so a ref names one file in any notebook. Throws when the id
 * is taken, naming the notebook that has it if it's another one.
 */
export function assertNewSourceId(db: DatabaseSync, id: string, notebookId: string): void {
  if (!ID_PATTERN.test(id)) throw new Error(`Source id must match ${ID_PATTERN}: ${id}`)
  const existing = getSource(db, id)
  if (!existing) return
  if (existing.notebookId === notebookId) throw new Error(`Source already exists: ${id}`)
  throw new Error(`Source id ${id} is already used in notebook ${existing.notebookId}`)
}

export function removeSource(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM sources WHERE id = ?').run(id).changes > 0
}

/** Unregisters a source; Corvus's own copy (an upload, a book or a clone) goes with it. */
export async function deleteSource(
  db: DatabaseSync,
  id: string,
  dirs: OwnedDirs,
): Promise<boolean> {
  const record = getSource(db, id)
  if (!record) return false
  if (record.kind === 'folder' || (record.kind === 'git' && !record.config.remote)) {
    return removeSource(db, id)
  }
  return withSourceLock(db, id, () => deleteOwnedNow(db, id, dirs))
}

// Waits for a running book write or upload, which would otherwise write into the folder as it goes.
async function deleteOwnedNow(db: DatabaseSync, id: string, dirs: OwnedDirs): Promise<boolean> {
  const record = getSource(db, id)
  if (!record) return false
  removeSource(db, id)
  if (record.kind === 'book') await removeBook(dirs.booksDir, record.rootPath)
  if (record.kind === 'file') await removeUpload(dirs.uploadsDir, record.rootPath)
  if (record.kind === 'git' && record.config.remote) await removeClone(record.rootPath)
  return true
}

export function getSource(db: DatabaseSync, id: string): SourceRecord | null {
  const row = db.prepare('SELECT * FROM sources WHERE id = ?').get(id)
  return row ? toRecord(row) : null
}

/** One notebook's sources. */
export function listSources(db: DatabaseSync, notebookId: string): SourceRecord[] {
  return db
    .prepare('SELECT * FROM sources WHERE notebook_id = ? ORDER BY id')
    .all(notebookId)
    .map(toRecord)
}

/** Every notebook's sources, for work that isn't scoped to one (watchers, indexing). */
export function listAllSources(db: DatabaseSync): SourceRecord[] {
  return db.prepare('SELECT * FROM sources ORDER BY id').all().map(toRecord)
}

export async function loadSource(db: DatabaseSync, id: string): Promise<Source> {
  const record = getSource(db, id)
  if (!record) {
    throw new Error(`Unknown source: ${id}`)
  }
  return openSource(db, record.id, record.kind, record.rootPath, record.config)
}

async function openSource(
  db: DatabaseSync,
  id: string,
  kind: SourceKind,
  rootPath: string,
  ownConfig: SourceConfig,
): Promise<Source> {
  // Git and folder sources are editable by the agent unless their config says readOnly.
  const writable = ownConfig.readOnly !== true
  const config =
    kind === 'git' || kind === 'folder'
      ? applyManifest(ownConfig, await readManifest(rootPath).catch(() => null))
      : ownConfig
  if (kind === 'git') {
    const location = db.location()
    const dataDirs = location === null ? [] : [dirname(location)]
    return createGitSource(id, rootPath, config, { writable, dataDirs })
  }
  if (kind === 'file') return createFileSource(id, rootPath, config)
  if (kind === 'book') return createBookSource(id, rootPath, config)
  return createFolderSource(id, rootPath, config, { writable })
}

function toRecord(row: Record<string, unknown>): SourceRecord {
  const { id, notebook_id, kind, root_path, config_json, last_indexed_at } = row
  if (
    typeof id !== 'string' ||
    typeof notebook_id !== 'string' ||
    typeof root_path !== 'string' ||
    typeof config_json !== 'string'
  ) {
    throw new Error('Malformed sources row')
  }
  if (kind !== 'git' && kind !== 'folder' && kind !== 'file' && kind !== 'book') {
    throw new Error(`Unknown source kind: ${String(kind)}`)
  }
  return {
    id,
    notebookId: notebook_id,
    kind,
    rootPath: root_path,
    config: parseConfig(config_json),
    lastIndexedAt: typeof last_indexed_at === 'string' ? last_indexed_at : null,
  }
}

function parseConfig(json: string): SourceConfig {
  const value: unknown = JSON.parse(json)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Source config must be a JSON object')
  }
  const config: SourceConfig = {}
  if ('include' in value) config.include = stringArray(value.include, 'include')
  if ('ignore' in value) config.ignore = stringArray(value.ignore, 'ignore')
  if ('maxFileBytes' in value) {
    if (typeof value.maxFileBytes !== 'number') throw new Error('maxFileBytes must be a number')
    config.maxFileBytes = value.maxFileBytes
  }
  if ('roles' in value) {
    if (!Array.isArray(value.roles)) throw new Error('roles must be an array')
    config.roles = value.roles.map((rule: unknown) => {
      if (typeof rule !== 'object' || rule === null || !('glob' in rule) || !('role' in rule)) {
        throw new Error('Each role rule needs glob and role')
      }
      const { glob, role } = rule
      const knownRole = ROLES.find((r) => r === role)
      if (typeof glob !== 'string' || !knownRole) {
        throw new Error(`Invalid role rule: ${JSON.stringify(rule)}`)
      }
      return { glob, role: knownRole }
    })
  }
  if ('readOnly' in value) {
    if (typeof value.readOnly !== 'boolean') throw new Error('readOnly must be a boolean')
    if (value.readOnly) config.readOnly = true
  }
  if ('remote' in value) config.remote = parseRemote(value.remote)
  return config
}

/** Turns the agent's edits to a git or folder source on or off. */
export function setSourceReadOnly(db: DatabaseSync, id: string, readOnly: boolean): SourceRecord {
  const record = getSource(db, id)
  if (!record) throw new Error(`Unknown source: ${id}`)
  if (record.kind !== 'git' && record.kind !== 'folder') {
    throw new Error(`Only git and folder sources can be edited: ${id} is a ${record.kind} source`)
  }
  if (!readOnly && record.config.remote) {
    throw new Error(
      `Corvus pulls ${id} from ${record.config.remote.url}, so the agent can't edit it`,
    )
  }
  const config: SourceConfig = { ...record.config }
  if (readOnly) config.readOnly = true
  else delete config.readOnly
  db.prepare('UPDATE sources SET config_json = ? WHERE id = ?').run(JSON.stringify(config), id)
  return { ...record, config }
}

/** Records how a cloned source's last pull went. */
export function setSourceRemote(
  db: DatabaseSync,
  id: string,
  remote: NonNullable<SourceConfig['remote']>,
): void {
  const record = getSource(db, id)
  if (!record) return
  const config: SourceConfig = { ...record.config, remote }
  db.prepare('UPDATE sources SET config_json = ? WHERE id = ?').run(JSON.stringify(config), id)
}

function parseRemote(value: unknown): NonNullable<SourceConfig['remote']> {
  if (typeof value !== 'object' || value === null || !('url' in value)) {
    throw new Error('remote needs a url')
  }
  if (typeof value.url !== 'string') throw new Error('remote.url must be a string')
  const remote: NonNullable<SourceConfig['remote']> = { url: value.url }
  if ('pulledAt' in value && typeof value.pulledAt === 'string') remote.pulledAt = value.pulledAt
  if ('error' in value && typeof value.error === 'string') remote.error = value.error
  return remote
}

function stringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new Error(`${name} must be an array of strings`)
  }
  return value
}
