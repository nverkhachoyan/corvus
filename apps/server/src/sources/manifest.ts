import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { isEnoent } from './files.ts'
import type { Role, SourceConfig } from './types.ts'

const MANIFEST_NAMES = ['.corvus.yml', '.corvus.yaml'] as const

const MAX_MANIFEST_BYTES = 64 * 1024
const ROLES: readonly Role[] = ['reference', 'work', 'progress']

type ManifestRules = Required<Pick<SourceConfig, 'ignore' | 'roles'>>

/** A source's own manifest: the rules it adds, or why it was ignored (then `rules` is null). */
export type Manifest = { path: string; rules: ManifestRules | null; error: string | null }

/** Reads `.corvus.yml` (or `.corvus.yaml`) at a folder or git source's root; null when it has none. */
export async function readManifest(root: string): Promise<Manifest | null> {
  for (const name of MANIFEST_NAMES) {
    const full = join(root, name)
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(full)
    } catch (err) {
      if (isEnoent(err)) continue
      throw err
    }
    if (!info.isFile()) return invalid(name, 'it is not a regular file')
    if (info.size > MAX_MANIFEST_BYTES) {
      return invalid(name, `it is larger than ${MAX_MANIFEST_BYTES / 1024} KB`)
    }
    let value: unknown
    try {
      value = parseYaml(await readFile(full, 'utf8'), { mapAsMap: true })
    } catch (err) {
      return invalid(name, err instanceof Error ? firstLine(err.message) : String(err))
    }
    try {
      return { path: name, rules: parseRules(value), error: null }
    } catch (err) {
      return invalid(name, err instanceof Error ? err.message : String(err))
    }
  }
  return null
}

/** The source's own config wins: manifest ignores add to it, and its roles come after. */
export function applyManifest(config: SourceConfig, manifest: Manifest | null): SourceConfig {
  if (!manifest?.rules) return config
  const { ignore, roles } = manifest.rules
  const merged: SourceConfig = { ...config }
  if (ignore.length > 0) merged.ignore = [...(config.ignore ?? []), ...ignore]
  if (roles.length > 0) merged.roles = [...(config.roles ?? []), ...roles]
  return merged
}

function parseRules(value: unknown): ManifestRules {
  if (value === null || value === undefined) return { ignore: [], roles: [] }
  if (!(value instanceof Map)) throw new Error('expected a mapping with ignore and roles keys')
  const unknown = [...value.keys()].filter((k) => k !== 'ignore' && k !== 'roles')
  if (unknown.length > 0) {
    throw new Error(`unknown key ${JSON.stringify(String(unknown[0]))} (expected ignore, roles)`)
  }
  return { ignore: parseIgnore(value.get('ignore')), roles: parseRoles(value.get('roles')) }
}

function parseIgnore(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (typeof value === 'string') return [checkGlob(value, 'ignore')]
  if (!Array.isArray(value)) throw new Error('ignore must be a list of globs')
  return value.map((glob) => checkGlob(glob, 'ignore'))
}

function parseRoles(value: unknown): { glob: string; role: Role }[] {
  if (value === undefined || value === null) return []
  if (value instanceof Map) {
    return [...value.entries()].map(([glob, role]) => ({
      glob: checkGlob(glob, 'roles'),
      role: checkRole(role),
    }))
  }
  if (!Array.isArray(value)) throw new Error('roles must map globs to roles')
  return value.map((rule) => {
    if (!(rule instanceof Map) || !rule.has('glob') || !rule.has('role')) {
      throw new Error('each roles entry needs glob and role')
    }
    return { glob: checkGlob(rule.get('glob'), 'roles'), role: checkRole(rule.get('role')) }
  })
}

function checkGlob(glob: unknown, key: string): string {
  if (typeof glob !== 'string' || glob.trim() === '') {
    throw new Error(`${key} has a glob that isn't a non-empty string: ${JSON.stringify(glob)}`)
  }
  return glob
}

function checkRole(role: unknown): Role {
  const known = ROLES.find((r) => r === role)
  if (!known) {
    throw new Error(`unknown role ${JSON.stringify(role)} (expected ${ROLES.join(', ')})`)
  }
  return known
}

function invalid(path: string, reason: string): Manifest {
  return { path, rules: null, error: `${path} was ignored: ${reason}` }
}

function firstLine(text: string): string {
  return text.split('\n')[0] ?? text
}
