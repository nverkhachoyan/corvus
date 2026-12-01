import { realpath } from 'node:fs/promises'
import { isAbsolute, matchesGlob, resolve, sep } from 'node:path'
import type { Role, SourceConfig } from './types.ts'

const BINARY_SAMPLE_BYTES = 8000

/** Directories no source lists, reads or indexes. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules'])

/** Whether any segment of `relPath` is a skipped directory (`.git/config`, `a/node_modules/b`). */
export function hasSkippedSegment(relPath: string): boolean {
  return relPath.split('/').some((seg) => SKIPPED_DIRS.has(seg))
}

/**
 * The error `read()` and `version()` throw for a path `list()` would leave out (ignored, outside
 * `include`, or under a skipped directory). It carries `code: 'ENOENT'`, so callers treat it as
 * a missing file and don't reveal whether the file exists.
 */
export function notListedError(relPath: string): Error {
  return Object.assign(new Error(`Not part of this source: ${relPath}`), { code: 'ENOENT' })
}

export async function resolveInside(root: string, relPath: string): Promise<string> {
  if (root.includes('\0')) {
    throw new Error('Root path must not contain NUL bytes')
  }
  if (relPath.length === 0) {
    throw new Error('Path must not be empty')
  }
  if (relPath.includes('\0')) {
    throw new Error('Path must not contain NUL bytes')
  }
  if (isAbsolute(relPath)) {
    throw new Error(`Path must be relative: ${relPath}`)
  }
  if (relPath.split('/').includes('..')) {
    throw new Error(`Path must not contain ".." segments: ${relPath}`)
  }

  const realRoot = await realpath(root)
  const candidate = resolve(realRoot, relPath)
  const realTarget = await realpath(candidate)

  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
  if (!realTarget.startsWith(prefix)) {
    throw new Error(`Path resolves outside source root: ${relPath}`)
  }

  return realTarget
}

export function isIncluded(config: SourceConfig, relPath: string): boolean {
  if (config.include && config.include.length > 0) {
    const matchedInclude = config.include.some((glob) => matchesGlob(relPath, glob))
    if (!matchedInclude) {
      return false
    }
  }
  if (config.ignore && config.ignore.length > 0) {
    const matchedIgnore = config.ignore.some((glob) => matchesGlob(relPath, glob))
    if (matchedIgnore) {
      return false
    }
  }
  return true
}

export function roleFor(config: SourceConfig, relPath: string): Role {
  if (config.roles) {
    for (const rule of config.roles) {
      if (matchesGlob(relPath, rule.glob)) {
        return rule.role
      }
    }
  }
  return 'work'
}

export function isProbablyBinary(buf: Uint8Array): boolean {
  const limit = Math.min(buf.length, BINARY_SAMPLE_BYTES)
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) {
      return true
    }
  }
  return false
}
