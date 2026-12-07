import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import {
  copyDatabase,
  formatReport,
  loadEvalSet,
  runEvalSet,
  touchesStudyLog,
} from '../evals/run.ts'
import { getSource } from '../registry.ts'
import { booksDirFor } from '../sources/books.ts'
import { uploadsDirFor } from '../sources/uploads.ts'
import { openDb } from '../store/db.ts'
import { type CliIo, errorMessage, resolveDataDir, resolveNotebook, USAGE } from './args.ts'
import { resolveProvider } from './chat.ts'

export async function runEval(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebookFlag: string | undefined,
): Promise<number> {
  let parsed: {
    values: { provider?: string; only?: string[]; out?: string; 'keep-threads'?: boolean }
    positionals: string[]
  }
  try {
    parsed = parseArgs({
      args,
      options: {
        provider: { type: 'string' },
        only: { type: 'string', multiple: true },
        out: { type: 'string' },
        'keep-threads': { type: 'boolean' },
      },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  const [setPath, ...extra] = parsed.positionals
  if (!setPath || extra.length > 0) {
    io.err(USAGE)
    return 2
  }
  let copyDir: string | null = null
  let evalDb = db
  try {
    const set = loadEvalSet(setPath)
    const only = parsed.values.only
    const isolated = set.questions.some((q) => (!only || only.includes(q.id)) && touchesStudyLog(q))
    let evalIo = io
    if (isolated) {
      copyDir = mkdtempSync(join(tmpdir(), 'corvus-eval-'))
      copyDatabase(db, copyDir)
      const dataDir = resolveDataDir(io)
      // Book and upload sources read their files from the data dir, so the copy links to them.
      for (const dir of [booksDirFor(dataDir), uploadsDirFor(dataDir)]) {
        if (existsSync(dir)) symlinkSync(dir, join(copyDir, basename(dir)))
      }
      evalDb = openDb(copyDir)
      evalIo = { ...io, dataDir: copyDir }
      io.out('study log questions run on a copy of the database, removed afterwards')
    }
    const provider = await resolveProvider(evalIo, parsed.values.provider)
    const notebookId = getSource(evalDb, set.source)
      ? undefined
      : resolveNotebook(evalDb, notebookFlag, process.env.CORVUS_NOTEBOOK)
    const results = await runEvalSet(evalDb, provider, set, {
      ...(notebookId ? { notebookId } : {}),
      ...(only ? { only } : {}),
      keepThreads: parsed.values['keep-threads'] === true,
      isolated,
      onResult: (r) =>
        io.out(
          `${r.id}: ${r.verdict} (${(r.durationMs / 1000).toFixed(0)}s)${r.missing.length ? ` missing ${r.missing.join('; ')}` : ''}${r.error ? ` error: ${r.error}` : ''}`,
        ),
    })
    const report = formatReport(set, results, provider.label)
    if (parsed.values.out) {
      writeFileSync(parsed.values.out, `${report}\n`)
      io.out(`report written to ${parsed.values.out}`)
    }
    return results.some((r) => r.verdict === 'error') ? 1 : 0
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  } finally {
    if (copyDir) {
      if (evalDb !== db) evalDb.close()
      rmSync(copyDir, { recursive: true, force: true })
    }
  }
}
