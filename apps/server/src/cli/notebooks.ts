import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import {
  createNotebook,
  deleteNotebook,
  listNotebooks,
  renameNotebook,
} from '../notebooks/notebooks.ts'
import { booksDirFor } from '../sources/books.ts'
import { uploadsDirFor } from '../sources/uploads.ts'
import { type CliIo, errorMessage, resolveDataDir } from './args.ts'

export async function runNotebook(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  const [sub, ...rest] = args
  try {
    if (sub === 'list' && rest.length === 0) {
      for (const n of listNotebooks(db)) io.out(`${n.id}  ${n.name}`)
      return 0
    }
    if (sub === 'add') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { id: { type: 'string' } },
        allowPositionals: true,
      })
      if (positionals.length === 0) {
        io.err('Usage: corvus notebook add <name...> [--id <id>]')
        return 2
      }
      const created = createNotebook(db, { name: positionals.join(' '), id: values.id })
      io.out(`Added notebook ${created.id}: ${created.name}`)
      return 0
    }
    if (sub === 'rename') {
      const [id, ...name] = rest
      if (!id || name.length === 0) {
        io.err('Usage: corvus notebook rename <id> <name...>')
        return 2
      }
      if (!renameNotebook(db, id, name.join(' '))) {
        io.err(`Unknown notebook: ${id}`)
        return 1
      }
      return 0
    }
    if (sub === 'remove') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { yes: { type: 'boolean' } },
        allowPositionals: true,
      })
      const [id] = positionals
      if (!id || positionals.length !== 1) {
        io.err('Usage: corvus notebook remove <id> --yes')
        return 2
      }
      if (values.yes !== true) {
        io.err(
          `Removing ${id} deletes its chats, quizzes and decks and unregisters its sources ` +
            '(repos and folders stay on disk). Run again with --yes to do it.',
        )
        return 1
      }
      const dataDir = resolveDataDir(io)
      const removed = await deleteNotebook(db, id, {
        uploadsDir: uploadsDirFor(dataDir),
        booksDir: booksDirFor(dataDir),
      })
      if (!removed) {
        io.err(`Unknown notebook: ${id}`)
        return 1
      }
      return 0
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  io.err(
    'Usage: corvus notebook list | add <name...> [--id <id>] | rename <id> <name...> | remove <id> --yes',
  )
  return 2
}
