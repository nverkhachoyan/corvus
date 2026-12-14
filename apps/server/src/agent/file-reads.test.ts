import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createThread, deleteThread } from '../chat/threads.ts'
import { addSource, removeSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import { createFileReads } from './file-reads.ts'

async function setup() {
  const db = openMemoryDb()
  await addSource(db, {
    notebookId: 'default',
    id: 'notes',
    kind: 'folder',
    rootPath: await tempDir('corvus-file-reads-'),
  })
  return db
}

const count = (db: ReturnType<typeof openMemoryDb>) =>
  db.prepare('SELECT count(*) AS n FROM agent_file_reads').get()?.n

describe('file reads', () => {
  it("keeps a chat's latest version per file, and drops it with the chat or the source", async () => {
    const db = await setup()
    try {
      const chat = createThread(db, { notebookId: 'default' })
      createFileReads(db, chat.id).record('notes', 'a.md', 'v1')
      createFileReads(db, chat.id).record('notes', 'a.md', 'v2')
      createFileReads(db, chat.id).record('notes', 'b.md', 'v1')
      expect(createFileReads(db, chat.id).last('notes', 'a.md')).toBe('v2')
      expect(createFileReads(db, chat.id).last('notes', 'c.md')).toBeNull()
      expect(count(db)).toBe(2)

      deleteThread(db, chat.id)
      expect(count(db)).toBe(0)

      const next = createThread(db, { notebookId: 'default' })
      createFileReads(db, next.id).record('notes', 'a.md', 'v3')
      removeSource(db, 'notes')
      expect(count(db)).toBe(0)
    } finally {
      db.close()
    }
  })

  it('keeps reads in memory for a context with no live chat', async () => {
    const db = await setup()
    try {
      const reads = createFileReads(db, 'no-such-thread')
      reads.record('notes', 'a.md', 'v1')
      expect(reads.last('notes', 'a.md')).toBe('v1')
      expect(createFileReads(db, null).last('notes', 'a.md')).toBeNull()
      expect(count(db)).toBe(0)
    } finally {
      db.close()
    }
  })
})
