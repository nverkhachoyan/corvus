import type { Role } from '@corvus/shared/common'

export type RoleGlob = { glob: string; role: Role }

function asRole(value: string): Role | null {
  return value === 'reference' || value === 'work' || value === 'progress' ? value : null
}

export function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function parseRoleGlobs(
  raw: string,
): { ok: true; roles: RoleGlob[] } | { ok: false; error: string } {
  const roles: RoleGlob[] = []

  for (const line of parseLines(raw)) {
    const eqIdx = line.lastIndexOf('=')
    if (eqIdx === -1) {
      return {
        ok: false,
        error: `Invalid role line "${line}". Expected "glob=role" (reference, work, or progress).`,
      }
    }
    const glob = line.slice(0, eqIdx).trim()
    const rawRole = line.slice(eqIdx + 1).trim()
    if (glob.length === 0) {
      return { ok: false, error: `Missing glob in role line "${line}".` }
    }
    const role = asRole(rawRole)
    if (!role) {
      return {
        ok: false,
        error: `Invalid role "${rawRole}" in "${line}". Use reference, work, or progress.`,
      }
    }
    roles.push({ glob, role })
  }

  return { ok: true, roles }
}

/**
 * A source id taken from the last segment of a path, in the form the server accepts
 * (`[a-z0-9][a-z0-9-]*`): `~/projects/System Programming/` → `system-programming`.
 */
export function suggestSourceId(path: string): string {
  const segments = path
    .trim()
    .split(/[\\/]+/)
    .filter((s) => s.length > 0 && s !== '~')
  const last = segments.at(-1) ?? ''
  return last
    .replace(/\.git$/i, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Whether the path field holds a repository address for Corvus to clone, not a path on the server. */
export function isRepoAddress(path: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(path.trim())
}
