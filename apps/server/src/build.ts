import { fileURLToPath } from 'node:url'
import type { BuildDto } from '@corvus/shared/build'
import { readBuildCommit, readPackageVersion } from '@corvus/shared/build-info'

export const CORVUS_ROOT = fileURLToPath(new URL('../../..', import.meta.url))

/** Read once at startup: a process keeps running the code it started with, whatever is pulled later. */
export async function readServerBuild(rootDir: string = CORVUS_ROOT): Promise<BuildDto> {
  const startedAt = new Date().toISOString()
  const [version, commit] = await Promise.all([
    readPackageVersion(rootDir),
    readBuildCommit(rootDir),
  ])
  return { version, commit, startedAt }
}
