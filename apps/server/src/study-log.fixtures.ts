import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { addSource, loadSource } from './registry.ts'
import { openMemoryDb } from './store/index.ts'
import type { WriteOptions } from './study-log.ts'

const LINES = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')

export async function studyLogWorkspace() {
  const db = openMemoryDb()
  const bookDir = await tempDir('corvus-study-log-book-')
  await mkdir(join(bookDir, 'ch05'), { recursive: true })
  await writeFile(join(bookDir, 'ch05', '01-io.md'), `${LINES}\n`)
  const repoDir = await tempDir('corvus-study-log-repo-')
  await mkdir(join(repoDir, 'exercises', 'chapter06'), { recursive: true })
  await writeFile(join(repoDir, 'exercises', 'chapter06', 'copy.c'), `${LINES}\n`)
  await addSource(db, { notebookId: 'default', id: 'bk', kind: 'folder', rootPath: bookDir })
  await addSource(db, { notebookId: 'default', id: 'repo', kind: 'folder', rootPath: repoDir })
  let clock = Date.parse('2026-11-01T10:00:00Z')
  const opts: WriteOptions = {
    loadSource: (id) => loadSource(db, id),
    threadId: null,
    requireRefs: true,
    dedupe: true,
    now: () => {
      clock += 60_000
      return new Date(clock)
    },
  }
  return { db, opts }
}
