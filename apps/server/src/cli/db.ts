import { parseArgs } from 'node:util'
import { checkBackup, listBackups, restoreBackup, saveBackup } from '../store/backups.ts'
import { backupsDirFor } from '../store/db.ts'
import { type CliIo, errorMessage, resolveDataDir } from './args.ts'

const USAGE = 'Usage: corvus db backup [--to <file>] | backups | restore <file> --yes'

// Runs without the CLI's own connection: a restore must be the only process with the database
// open, and must still work when it can't be opened.
export async function runDb(args: string[], io: CliIo): Promise<number> {
  const [sub, ...rest] = args
  try {
    if (sub === 'backup') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { to: { type: 'string' } },
        allowPositionals: true,
      })
      if (positionals.length > 0) {
        io.err(USAGE)
        return 2
      }
      const saved = saveBackup(resolveDataDir(io), values.to)
      io.out(`Saved a copy of the database (schema v${saved.schemaVersion}) to ${saved.path}`)
      return 0
    }
    if (sub === 'backups' && rest.length === 0) {
      const dataDir = resolveDataDir(io)
      const copies = listBackups(dataDir)
      if (copies.length === 0) {
        io.out(`No copies in ${backupsDirFor(dataDir)} yet; make one with corvus db backup.`)
        return 0
      }
      for (const copy of copies) {
        const version = copy.schemaVersion === null ? 'v?' : `v${copy.schemaVersion}`
        io.out(
          `${localTime(copy.modifiedAt)}  ${version.padEnd(4)}  ${size(copy.bytes).padStart(8)}  ${copy.path}`,
        )
      }
      return 0
    }
    if (sub === 'restore') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { yes: { type: 'boolean' } },
        allowPositionals: true,
      })
      const [file] = positionals
      if (file === undefined || positionals.length !== 1) {
        io.err(USAGE)
        return 2
      }
      const dataDir = resolveDataDir(io)
      if (values.yes !== true) {
        const version = checkBackup(file)
        io.err(
          `Restoring replaces the database in ${dataDir} with ${file} (schema v${version}); ` +
            'the current one is saved to the backups folder first. Books, uploads and repositories ' +
            'in the data directory are left as they are. Run again with --yes to do it.',
        )
        return 1
      }
      const result = await restoreBackup(dataDir, file)
      if (result.saved !== null) io.out(`Saved the database it replaced to ${result.saved}`)
      io.out(`Restored ${file} (schema v${result.restoredVersion}).`)
      if (result.restoredVersion < result.latestVersion) {
        io.out(`Corvus upgrades it to schema v${result.latestVersion} the next time it starts.`)
      }
      return 0
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  io.err(USAGE)
  return 2
}

function localTime(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ` +
    `${pad(at.getHours())}:${pad(at.getMinutes())}`
  )
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
