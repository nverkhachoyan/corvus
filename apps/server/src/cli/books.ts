import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { addBook } from '../books/add.ts'
import {
  agentPass,
  proposeBookChapterSplits,
  readJobEdits,
  readJobSplits,
  splitJobChapters,
} from '../books/agent.ts'
import { addAsides, listAsides, parseAsideFile, removeAside } from '../books/asides.ts'
import { listBookFlags, listEdits, listOverrides } from '../books/flags.ts'
import { splitBookChapter } from '../books/overrides.ts'
import { bookStudyNotes } from '../books/study-notes.ts'
import { dateIn } from '../learner-time.ts'
import { getSource } from '../registry.ts'
import { booksDirFor, extractPdf, readIngestJob } from '../sources/books.ts'
import { type CliIo, errorMessage, type NotebookResolver, resolveDataDir } from './args.ts'
import { resolveProvider } from './chat.ts'

const BOOK_USAGE = `Usage: corvus book extract <file.pdf> [--pages <a-b>] [--chapter <NN>] [--title <t>]
              [--agent <provider>[:<model>]] [--agent-pages flagged|all] [--book <id>]
       corvus book add <id> (<folder> | --job <job>) --chapter <NN> [--title <t>] [--author <a>] [--replace]
       corvus book split <id> --chapter <NN> [--provider <provider>[:<model>]] [--dry-run] [--reset]
       corvus book flags <id> [--chapter <chNN>] [--all]
       corvus book edits <id> [--chapter <chNN>] [--refused]
       corvus book notes <id> [--tag <tag>]`

const ASIDE_USAGE =
  'Usage: corvus aside add <book> <file.yaml> | aside list <book> [--chapter <chNN>] | aside remove <id>'

const BOOK_OPTIONS = {
  chapter: { type: 'string' },
  title: { type: 'string' },
  author: { type: 'string' },
  replace: { type: 'boolean' },
  job: { type: 'string' },
  pages: { type: 'string' },
  all: { type: 'boolean' },
  agent: { type: 'string' },
  'agent-pages': { type: 'string' },
  book: { type: 'string' },
  refused: { type: 'boolean' },
  provider: { type: 'string' },
  'dry-run': { type: 'boolean' },
  reset: { type: 'boolean' },
  tag: { type: 'string' },
} as const

type BookValues = ReturnType<
  typeof parseArgs<{ options: typeof BOOK_OPTIONS; allowPositionals: true }>
>['values']

async function runBookExtract(
  positionals: string[],
  values: BookValues,
  db: DatabaseSync,
  io: CliIo,
): Promise<number> {
  const [pdf] = positionals
  if (positionals.length !== 1 || !pdf) {
    io.err(BOOK_USAGE)
    return 2
  }
  if (values.pages && !/^\d+-\d+$/.test(values.pages)) {
    io.err('--pages is a range of PDF pages, e.g. 12-40')
    return 2
  }
  try {
    const { job, summary } = await extractPdf({
      dataDir: resolveDataDir(io),
      pdf,
      pages: values.pages,
      chapter: values.chapter,
      title: values.title,
    })
    io.out(
      `Extracted ${summary.pages} pages of ${job.pdf.file} in ${summary.seconds}s: ` +
        `${summary.flags} flag${summary.flags === 1 ? '' : 's'} (${job.folder})`,
    )
    for (const c of summary.chapters) {
      io.out(`  ${c.number}  ${c.title}: ${c.blocks} blocks, ${c.figures} figures`)
    }
    if (values.agent) {
      const [providerId = '', model] = values.agent.split(':')
      const provider = await resolveProvider(io, providerId)
      if (!provider.complete) throw new Error(`${provider.label} can't take page images`)
      const pages = values['agent-pages'] === 'all' ? 'all' : 'flagged'
      const recorded = values.book
        ? listEdits(db, values.book).filter((e) => e.status === 'accepted')
        : []
      const pass = await agentPass({
        job,
        provider,
        model,
        pages,
        recorded,
        fixed: values.book ? listOverrides(db, values.book) : [],
        onPage: (done, total) => io.err(`  agent: page ${done} of ${total}`),
      })
      io.out(
        `Agent pass (${provider.label}${model ? `, ${model}` : ''}, ${pages} pages): ` +
          `${pass.pages} pages, ${pass.accepted} edited, ${pass.unchanged} unchanged, ` +
          `${pass.refused.length} refused, $${pass.costUsd.toFixed(2)}`,
      )
      for (const r of pass.refused) io.out(`  refused ${r.chapter} p${r.pdfPage}: ${r.reason}`)
      const splitPass = await splitJobChapters({ job, provider, model })
      if (splitPass.chapters.size > 0) {
        for (const [ch, splits] of splitPass.chapters) {
          io.out(`  proposed ${splits.length} sections for ${ch}`)
        }
      }
    }
    io.out(`Add a chapter with: corvus book add <id> --job ${job.id} --chapter <NN>`)
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

async function runBookAdd(
  positionals: string[],
  values: BookValues,
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  const [id, folder] = positionals
  const chapter = values.chapter
  const fromJob = values.job !== undefined
  if (!id || !chapter || positionals.length !== (fromJob ? 1 : 2) || (!fromJob && !folder)) {
    io.err(BOOK_USAGE)
    return 2
  }
  const notebookId = notebook()
  if (!notebookId) return 1
  try {
    const dataDir = resolveDataDir(io)
    const job = values.job ? await readIngestJob(dataDir, values.job) : null
    const jobSplits = job ? await readJobSplits(job) : null
    const result = await addBook(db, {
      id,
      notebookId,
      folder: job ? job.folder : resolve(folder ?? ''),
      chapter,
      title: values.title,
      author: values.author,
      booksDir: booksDirFor(dataDir),
      replace: values.replace === true,
      pdf: job?.pdf,
      edits: job ? await readJobEdits(job) : undefined,
      splits: jobSplits?.get(`ch${chapter}`),
    })
    const kept = result.replaced ? `, ${result.kept} of ${result.oldBlocks} block ids kept` : ''
    const { open, settled } = result.flags
    const flags =
      open + settled > 0
        ? `, ${open} open flag${open === 1 ? '' : 's'}${settled ? ` (${settled} settled before)` : ''}`
        : ''
    const { applied, missed } = result.overrides
    const fixes =
      (applied + missed > 0
        ? `, ${applied} fix${applied === 1 ? '' : 'es'} replayed${missed ? ` (${missed} no longer match)` : ''}`
        : '') +
      (result.agentEdits > 0
        ? `, ${result.agentEdits} agent edit${result.agentEdits === 1 ? '' : 's'} replayed`
        : '')
    const { moved, dropped } = result.carried
    const carried =
      moved > 0
        ? `, study history moved with ${moved} renamed section${moved === 1 ? '' : 's'}`
        : ''
    io.out(
      `${result.replaced ? 'Replaced' : 'Added'} ${result.chapter} in book ${result.id}: ` +
        `${result.sections} sections, ${result.blocks} blocks${kept}${carried}, ` +
        `${result.figures} figures${flags}${fixes}, ${result.index.chunks} chunks indexed (${result.root})`,
    )
    if (dropped.length > 0) {
      io.out(
        `No section holds the text of ${dropped.map((t) => `"${t}"`).join(', ')} any more, ` +
          'so its recalls, warm-ups and reading progress no longer show',
      )
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

async function runBookSplit(
  positionals: string[],
  values: BookValues,
  db: DatabaseSync,
  io: CliIo,
): Promise<number> {
  const [id] = positionals
  const chapter = values.chapter
  if (positionals.length !== 1 || !id || !chapter) {
    io.err(BOOK_USAGE)
    return 2
  }
  try {
    if (values.reset) {
      const result = await splitBookChapter(db, {
        bookId: id,
        chapter,
        splits: [],
        booksDir: booksDirFor(resolveDataDir(io)),
      })
      io.out(`Reset ${result.chapter} in book ${id} to ${result.sections.length} section`)
      return 0
    }
    const [providerId, model] = values.provider
      ? values.provider.split(':')
      : [undefined, undefined]
    const provider = await resolveProvider(io, providerId)
    const proposal = await proposeBookChapterSplits(db, {
      bookId: id,
      chapter,
      provider,
      model,
    })
    if (proposal.splits.length < 2) {
      io.out(
        `No section splits proposed for ${chapter.startsWith('ch') ? chapter : `ch${chapter}`}`,
      )
      return 0
    }
    if (values['dry-run']) {
      io.out(`Proposed ${proposal.splits.length} sections:`)
      for (const [i, s] of proposal.splits.entries()) {
        io.out(`  ${i + 1}. ${s.block}  ${s.title}`)
      }
      return 0
    }
    const result = await splitBookChapter(db, {
      bookId: id,
      chapter,
      splits: proposal.splits,
      booksDir: booksDirFor(resolveDataDir(io)),
    })
    io.out(`Split ${result.chapter} in book ${id} into ${result.sections.length} sections:`)
    for (const [i, s] of result.sections.entries()) {
      io.out(`  ${i + 1}. ${s.file}  ${s.title}`)
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

function runBookFlags(
  positionals: string[],
  values: BookValues,
  db: DatabaseSync,
  io: CliIo,
): number {
  const [id] = positionals
  if (positionals.length !== 1 || !id) {
    io.err(BOOK_USAGE)
    return 2
  }
  const flags = listBookFlags(db, id, { chapter: values.chapter }).filter(
    (f) => values.all === true || f.status === 'open',
  )
  for (const f of flags) {
    const status = f.status === 'open' ? '' : ` [${f.status}]`
    io.out(
      `${f.id}  ${f.chapter} p${f.pdfPage}  ${f.blockId ?? '-'}  ${f.kind}: ${f.reason}${status}`,
    )
  }
  if (flags.length === 0) io.out('No open flags')
  return 0
}

function runBookEdits(
  positionals: string[],
  values: BookValues,
  db: DatabaseSync,
  io: CliIo,
): number {
  const [id] = positionals
  if (positionals.length !== 1 || !id) {
    io.err(BOOK_USAGE)
    return 2
  }
  const edits = listEdits(db, id, values.chapter).filter(
    (e) => values.refused !== true || e.status === 'refused',
  )
  for (const e of edits) {
    const by = `${e.provider}${e.model ? ` ${e.model}` : ''}`
    io.out(
      `${e.chapter} p${e.pdfPage}  ${e.status}  ${by}  ${dateIn(new Date(e.at), null)}${e.reason ? `: ${e.reason}` : ''}`,
    )
  }
  if (edits.length === 0) io.out('No agent edits')
  return 0
}

async function runBookNotes(
  positionals: string[],
  values: BookValues,
  db: DatabaseSync,
  io: CliIo,
): Promise<number> {
  const [id] = positionals
  if (positionals.length !== 1 || !id) {
    io.err(BOOK_USAGE)
    return 2
  }
  const record = getSource(db, id)
  if (record?.kind !== 'book') {
    io.err(`Unknown book: ${id}`)
    return 1
  }
  const markdown = await bookStudyNotes(db, record.notebookId, id, {
    tag: values.tag,
    zone: null,
  })
  io.out(markdown.trimEnd())
  return 0
}

export async function runBook(
  argv: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  const sub = argv[0]
  let parsed: ReturnType<typeof parseArgs<{ options: typeof BOOK_OPTIONS; allowPositionals: true }>>
  try {
    parsed = parseArgs({ args: argv.slice(1), options: BOOK_OPTIONS, allowPositionals: true })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  const { values, positionals } = parsed

  if (sub === 'extract') return runBookExtract(positionals, values, db, io)
  if (sub === 'add') return runBookAdd(positionals, values, db, io, notebook)
  if (sub === 'split') return runBookSplit(positionals, values, db, io)
  if (sub === 'flags') return runBookFlags(positionals, values, db, io)
  if (sub === 'edits') return runBookEdits(positionals, values, db, io)
  if (sub === 'notes') return runBookNotes(positionals, values, db, io)

  io.err(BOOK_USAGE)
  return 2
}

export async function runAside(args: string[], db: DatabaseSync, io: CliIo): Promise<number> {
  const sub = args[0]
  let parsed: ReturnType<
    typeof parseArgs<{ options: { chapter: { type: 'string' } }; allowPositionals: true }>
  >
  try {
    parsed = parseArgs({
      args: args.slice(1),
      options: { chapter: { type: 'string' } },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  const [first, second] = parsed.positionals
  try {
    if (sub === 'add' && first && second && parsed.positionals.length === 2) {
      const entries = parseAsideFile(await readFile(resolve(second), 'utf8'))
      const ids = await addAsides(db, first, entries)
      io.out(
        `Added ${ids.length} aside${ids.length === 1 ? '' : 's'} to ${first}: ${ids.join(', ')}`,
      )
      return 0
    }
    if (sub === 'list' && first && parsed.positionals.length === 1) {
      const asides = await listAsides(db, first, parsed.values.chapter)
      if (asides.length === 0) io.out('No asides.')
      for (const a of asides) {
        const flags = [a.kind, a.scope, a.stale ? 'stale' : null, a.missing ? 'missing' : null]
          .filter(Boolean)
          .join(', ')
        const explorer = a.explorer ? ` · explorer ${a.explorer.title}` : ''
        io.out(`${a.id}  ${a.file}#${a.block}  ${a.title} (${flags})${explorer}`)
      }
      return 0
    }
    if (sub === 'remove' && first && parsed.positionals.length === 1) {
      if (!removeAside(db, first)) {
        io.err(`Unknown aside: ${first}`)
        return 1
      }
      io.out(`Removed aside ${first}`)
      return 0
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  io.err(ASIDE_USAGE)
  return 2
}
