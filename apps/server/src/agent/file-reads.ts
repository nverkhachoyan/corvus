import type { DatabaseSync } from 'node:sqlite'
import { getThread } from '../chat/threads.ts'

export type FileReads = {
  record(sourceId: string, path: string, version: string): void
  last(sourceId: string, path: string): string | null
}

// Tools run in a fresh MCP process each turn, so a chat's reads are kept in the database; a
// context with no live chat (a standalone MCP client) keeps them for its own lifetime.
export function createFileReads(db: DatabaseSync, threadId: string | null): FileReads {
  const local = new Map<string, string>()
  const key = (sourceId: string, path: string) => `${sourceId}\0${path}`
  const chat = (): string | null =>
    threadId !== null && getThread(db, threadId) !== null ? threadId : null

  return {
    record(sourceId, path, version) {
      const thread = chat()
      if (thread === null) {
        local.set(key(sourceId, path), version)
        return
      }
      db.prepare(
        `INSERT INTO agent_file_reads (thread_id, source_id, path, version, seen_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (thread_id, source_id, path)
         DO UPDATE SET version = excluded.version, seen_at = excluded.seen_at`,
      ).run(thread, sourceId, path, version, new Date().toISOString())
    },
    last(sourceId, path) {
      const thread = chat()
      if (thread === null) return local.get(key(sourceId, path)) ?? null
      const row = db
        .prepare(
          'SELECT version FROM agent_file_reads WHERE thread_id = ? AND source_id = ? AND path = ?',
        )
        .get(thread, sourceId, path)
      return typeof row?.version === 'string' ? row.version : null
    },
  }
}
