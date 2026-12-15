import { access, chmod, readFile, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { StatusDto } from '@corvus/shared/notebooks'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { addSource } from '../registry.ts'
import { createTestApp } from './app.fixtures.ts'

async function realGit(): Promise<string> {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = join(dir, 'git')
    if (
      await access(candidate).then(
        () => true,
        () => false,
      )
    )
      return candidate
  }
  throw new Error('git is not on PATH')
}

const savedPath = process.env.PATH

afterEach(() => {
  process.env.PATH = savedPath
})

// The web app asks for the notebook's status every 10 seconds while it is open.
describe.skipIf(process.platform === 'win32')('notebook status poll cost', () => {
  it('runs two git processes per git source and no git log', async () => {
    const { db, app } = createTestApp()
    for (const id of ['notes', 'code']) {
      const repo = await tempDir(`corvus-status-${id}-`)
      await git(repo, 'init', '-b', 'main')
      await writeFile(join(repo, 'a.md'), '# a\n')
      await commitAll(repo, 'first')
      await writeFile(join(repo, 'b.md'), '# b\n')
      await addSource(db, { notebookId: 'default', id, kind: 'git', rootPath: repo })
    }

    const bin = await tempDir('corvus-status-bin-')
    const log = join(bin, 'calls.log')
    await writeFile(log, '')
    await writeFile(
      join(bin, 'git'),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexec ${JSON.stringify(await realGit())} "$@"\n`,
    )
    await chmod(join(bin, 'git'), 0o755)
    process.env.PATH = `${bin}${delimiter}${savedPath ?? ''}`

    const res = await app.request('/api/notebooks/default/status')
    expect(res.status).toBe(200)
    const status = (await res.json()) as StatusDto
    expect(status.sources.map((s) => [s.id, s.git?.branch, s.git?.uncommitted])).toEqual([
      ['code', 'main', 1],
      ['notes', 'main', 1],
    ])

    const calls = (await readFile(log, 'utf8')).split('\n').filter(Boolean)
    expect(calls).toHaveLength(4)
    expect(calls.filter((c) => /(^| )status /.test(c))).toHaveLength(2)
    expect(calls.some((c) => /(^| )log( |$)/.test(c))).toBe(false)
    db.close()
  })
})
