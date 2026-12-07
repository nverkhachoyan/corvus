// Importing this module registers an afterEach hook that removes every tempDir created during a test.
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach } from 'vitest'

const execFileAsync = promisify(execFile)

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

export async function tempDir(prefix = 'corvus-test-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
    { cwd, encoding: 'utf8' },
  )
  return stdout
}

export async function commitAll(cwd: string, message: string): Promise<string> {
  await git(cwd, 'add', '-A')
  await git(cwd, 'commit', '-m', message)
  return (await git(cwd, 'rev-parse', 'HEAD')).trim()
}

export async function writeFakeCli(dir: string, name: string, scriptBody: string): Promise<string> {
  const scriptPath = join(dir, name)
  await writeFile(scriptPath, `#!/usr/bin/env node\n${scriptBody}`, 'utf8')
  await chmod(scriptPath, 0o755)
  return scriptPath
}

export async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = []
  for await (const item of iter) items.push(item)
  return items
}
