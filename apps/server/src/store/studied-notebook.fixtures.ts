import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { reviewFlashcard } from '../artifacts/fsrs.ts'
import { addAttempt, saveArtifact } from '../artifacts/store.ts'
import { createAnnotation, saveProgress } from '../books/annotations.ts'
import { createAside } from '../books/asides.ts'
import { buildBook } from '../books/build.ts'
import { listOverrides } from '../books/flags.ts'
import { overrideBlock } from '../books/overrides.ts'
import { setReadingPlan } from '../books/plans.ts'
import { recordRecall } from '../books/recalls.ts'
import { fileBlocks } from '../books/split.ts'
import { saveTerms } from '../books/terms.ts'
import { recordWarmup } from '../books/warmups.ts'
import { addMessage, createThread } from '../chat/threads.ts'
import { insertExplorer } from '../explorers.ts'
import { fakeChatProvider } from '../http/app.fixtures.ts'
import { createApp } from '../http/app.ts'
import { indexSource } from '../index/indexer.ts'
import { createIngestRunner } from '../ingest/pdf.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { createPodcast, DEFAULT_SPEAKERS } from '../podcasts/store.ts'
import { addSource, loadSource } from '../registry.ts'
import { applySourceEdit } from '../source-edits.ts'
import { writeBook } from '../sources/books.ts'
import { writeStudyLog } from '../study-log.ts'
import { openMemoryDb } from './db.ts'

const CHAPTER =
  '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nTwo platters.\n\n## Inodes\n\nMetadata.\n'
const DISKS = 'ch06/01-disks.md'
const INODES = 'ch06/02-inodes.md'

/** A notebook with rows in every table a learner fills: a book, a repo, chat, explorers, decks, quizzes, recalls, plans. */
export async function studiedNotebook(db = openMemoryDb()) {
  const dataDir = await tempDir('corvus-studied-')
  const ingestDir = join(dataDir, 'ingest')
  const app = createApp({
    db,
    providers: [fakeChatProvider()],
    watchers: new Map(),
    startWatcher: async () => {},
    booksDir: join(dataDir, 'books'),
    uploadsDir: join(dataDir, 'uploads'),
    reposDir: join(dataDir, 'repos'),
    notebooksDir: join(dataDir, 'notebooks'),
    ingest: {
      dataDir: ingestDir,
      runner: createIngestRunner({ db, dataDir: ingestDir, providers: [] }),
    },
  })

  const built = buildBook({
    chapter: '06',
    transcription: {
      chapterFile: '06-files.md',
      text: CHAPTER,
      bytes: Buffer.from(CHAPTER),
      figures: [],
    },
    title: 'Operating Systems',
    author: 'Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(join(dataDir, 'books'), 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const book = await loadSource(db, 'bk')
  await indexSource(db, book)
  const disks = await book.read(DISKS)
  const block = fileBlocks(disks).find((b) => b.block.text.trim() === 'Two platters.')
  if (!block) throw new Error('no block')
  const cite = `bk:${DISKS}#${block.id}`
  const inodes = fileBlocks(await book.read(INODES)).find(
    (b) => b.block.text.trim() === 'Metadata.',
  )
  if (!inodes) throw new Error('no inodes block')
  await overrideBlock(db, {
    bookId: 'bk',
    blockId: inodes.id,
    text: 'File metadata.',
    booksDir: join(dataDir, 'books'),
  })
  const fix = listOverrides(db, 'bk')[0]
  if (!fix) throw new Error('no fix')

  const repo = join(dataDir, 'repo')
  await mkdir(repo, { recursive: true })
  await writeFile(join(repo, 'notes.md'), 'one\ntwo\n')
  await git(repo, 'init')
  await commitAll(repo, 'First')
  await addSource(db, { id: 'notes', notebookId: 'default', kind: 'git', rootPath: repo })
  const notes = await loadSource(db, 'notes')
  await indexSource(db, notes)

  const thread = createThread(db, { notebookId: 'default' })
  addMessage(db, thread.id, { role: 'user', content: 'hello' })
  const edit = await applySourceEdit(db, {
    source: notes,
    path: 'notes.md',
    change: { kind: 'replace', old: 'two', new: 'three' },
    threadId: thread.id,
  })

  const firstExplorer = insertExplorer(db, {
    notebookId: 'default',
    threadId: thread.id,
    title: 'Orbit',
    caption: 'An orbit',
    html: '<p>orbit</p>',
    model: null,
    cites: [cite],
  })
  const explorer = insertExplorer(db, {
    notebookId: 'default',
    threadId: thread.id,
    title: 'Orbit',
    caption: 'A better orbit',
    html: '<p>orbit 2</p>',
    model: null,
    replaces: firstExplorer,
  })

  const quiz = saveArtifact(db, {
    kind: 'quiz',
    title: 'Disks quiz',
    scope: { query: 'disks' },
    model: 'test-model',
    notebookId: 'default',
    threadId: thread.id,
    provenance: [],
    payload: {
      questions: [
        {
          prompt: 'How many platters?',
          choices: ['One', 'Two'],
          answer: 1,
          explanation: 'Two.',
          citations: [cite],
        },
      ],
    },
  })
  addAttempt(db, quiz, [0], ['sure'])
  const deck = saveArtifact(db, {
    kind: 'flashcards',
    title: 'Disks deck',
    scope: { query: 'disks' },
    model: 'test-model',
    notebookId: 'default',
    threadId: null,
    provenance: [],
    payload: {
      cards: [
        { front: 'Platters?', back: 'Two', citations: [cite] },
        { front: 'Sides used?', back: 'Both', citations: [cite] },
      ],
    },
  })
  const review = reviewFlashcard(db, deck, 0, 'again')

  const section = { notebookId: 'default', bookId: 'bk', chapter: '06', file: DISKS }
  saveProgress(db, 'default', 'bk', '06', { file: DISKS, scrollY: 10, block: block.id })
  recordRecall(db, { ...section, outcome: 'partial', peeked: false, gaps: '', threadId: null })
  recordWarmup(db, { ...section, questions: ['Why two?'], threadId: null })
  const [term] = saveTerms(db, {
    notebookId: 'default',
    bookId: 'bk',
    threadId: thread.id,
    terms: [
      {
        term: 'Platter',
        definition: 'A disk surface.',
        chapter: '06',
        file: DISKS,
        block: block.id,
      },
    ],
  }).saved
  setReadingPlan(db, { notebookId: 'default', bookId: 'bk', finishBy: '2099-01-01' })
  const annotation = await createAnnotation(db, 'default', {
    sourceId: 'bk',
    block: block.id,
    tags: ['disk'],
  })
  const aside = await createAside(db, 'bk', {
    at: cite,
    title: 'Why two',
    body: 'Two platters double the surface.',
    explorerId: explorer,
    by: 'test-model',
  })
  const logged = await writeStudyLog(
    db,
    'default',
    [{ kind: 'misconception', title: 'One platter only', refs: [cite] }],
    { loadSource: (id) => loadSource(db, id), threadId: null, requireRefs: true, dedupe: true },
  )
  if (!logged.ok) throw new Error(logged.errors.join('\n'))
  const podcast = createPodcast(db, {
    notebookId: 'default',
    title: 'Disks',
    scope: { query: 'disks' },
    options: { length: 'standard', speakers: DEFAULT_SPEAKERS },
  })
  createNotebook(db, { id: 'other', name: 'Other' })
  const folder = join(dataDir, 'papers')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'paper.md'), '# Paper\n\nOn disks.\n')

  return {
    db,
    app,
    ids: {
      thread: thread.id,
      edit: edit.edit.id,
      explorer,
      quiz,
      deck,
      podcast: podcast.id,
      review: review.reviewId,
      annotation: annotation.id,
      aside: aside.id,
      term: term?.id ?? '',
      studyLog: logged.changes[0]?.entry.id ?? '',
      file: DISKS,
      block: block.id,
      cite,
      fix: fix.id,
      folder,
    },
  }
}

type Ids = Awaited<ReturnType<typeof studiedNotebook>>['ids']

/** A request for each GET route, and the status it gets from the studied notebook. */
export function routePaths(ids: Ids): Record<string, { path: string; status?: number }> {
  const nb = '/api/notebooks/default'
  const bk = `${nb}/books/bk`
  return {
    'GET /api/activity': { path: '/api/activity' },
    'GET /api/artifacts/:id': { path: `/api/artifacts/${ids.quiz}` },
    'GET /api/artifacts/:id/missed-cards': { path: `/api/artifacts/${ids.quiz}/missed-cards` },
    'GET /api/artifacts/:id/progress': { path: `/api/artifacts/${ids.deck}/progress` },
    'GET /api/build': { path: '/api/build' },
    'GET /api/explorers/:id': { path: `/api/explorers/${ids.explorer}` },
    'GET /api/files': { path: `/api/files?ref=${encodeURIComponent(`bk:${ids.file}`)}` },
    'GET /api/ingest': { path: '/api/ingest' },
    'GET /api/ingest/:job': { path: '/api/ingest/none', status: 404 },
    'GET /api/ingest/:job/pages/:page': { path: '/api/ingest/none/pages/1', status: 404 },
    'GET /api/list': { path: `/api/list?ref=${encodeURIComponent('bk:')}` },
    'GET /api/notebooks': { path: '/api/notebooks' },
    'GET /api/notebooks/:notebookId/annotations': { path: `${nb}/annotations` },
    'GET /api/notebooks/:notebookId/annotations/tags': { path: `${nb}/annotations/tags` },
    'GET /api/notebooks/:notebookId/artifacts': { path: `${nb}/artifacts` },
    'GET /api/notebooks/:notebookId/books/:id': { path: bk },
    'GET /api/notebooks/:notebookId/books/:id/asides': { path: `${bk}/asides` },
    'GET /api/notebooks/:notebookId/books/:id/assets/*': {
      path: `${bk}/assets/ch06/none.png`,
      status: 404,
    },
    'GET /api/notebooks/:notebookId/books/:id/cards': { path: `${bk}/cards` },
    'GET /api/notebooks/:notebookId/books/:id/fixes': { path: `${bk}/fixes` },
    'GET /api/notebooks/:notebookId/books/:id/flags': { path: `${bk}/flags` },
    'GET /api/notebooks/:notebookId/books/:id/flags/*': {
      path: `${bk}/flags/06/none.png`,
      status: 404,
    },
    'GET /api/notebooks/:notebookId/books/:id/pages/:page': { path: `${bk}/pages/1`, status: 404 },
    'GET /api/notebooks/:notebookId/books/:id/pdf': { path: `${bk}/pdf`, status: 404 },
    'GET /api/notebooks/:notebookId/books/:id/progress': { path: `${bk}/progress` },
    'GET /api/notebooks/:notebookId/books/:id/recalls': { path: `${bk}/recalls` },
    'GET /api/notebooks/:notebookId/books/:id/terms': { path: `${bk}/terms` },
    'GET /api/notebooks/:notebookId/books/:id/study-notes': { path: `${bk}/study-notes` },
    'GET /api/notebooks/:notebookId/books/:id/warmups': { path: `${bk}/warmups` },
    'GET /api/notebooks/:notebookId/cover': { path: `${nb}/cover`, status: 404 },
    'GET /api/notebooks/:notebookId/explorers': { path: `${nb}/explorers` },
    'GET /api/notebooks/:notebookId/files': { path: `${nb}/files` },
    'GET /api/notebooks/:notebookId/flashcards/due': { path: `${nb}/flashcards/due` },
    'GET /api/notebooks/:notebookId/home': { path: `${nb}/home` },
    'GET /api/notebooks/:notebookId/overview': { path: `${nb}/overview` },
    'GET /api/notebooks/:notebookId/plans': { path: `${nb}/plans` },
    'GET /api/notebooks/:notebookId/podcasts': { path: `${nb}/podcasts` },
    'GET /api/notebooks/:notebookId/activity': { path: `${nb}/activity?tz=America/Los_Angeles` },
    'GET /api/notebooks/:notebookId/activity/:date': {
      path: `${nb}/activity/${new Date().toISOString().slice(0, 10)}?tz=America/Los_Angeles`,
    },
    'GET /api/notebooks/:notebookId/recalls/due': { path: `${nb}/recalls/due` },
    'GET /api/notebooks/:notebookId/terms/due': { path: `${nb}/terms/due` },
    'GET /api/notebooks/:notebookId/search': { path: `${nb}/search?q=platters` },
    'GET /api/notebooks/:notebookId/sources': { path: `${nb}/sources` },
    'GET /api/notebooks/:notebookId/status': { path: `${nb}/status` },
    'GET /api/notebooks/:notebookId/study-log': { path: `${nb}/study-log` },
    'GET /api/notebooks/:notebookId/threads': { path: `${nb}/threads` },
    'GET /api/podcasts/:id': { path: `/api/podcasts/${ids.podcast}` },
    'GET /api/podcasts/:id/audio': { path: `/api/podcasts/${ids.podcast}/audio`, status: 404 },
    'GET /api/providers': { path: '/api/providers' },
    'GET /api/settings': { path: '/api/settings' },
    'GET /api/source-edits/:id': { path: `/api/source-edits/${ids.edit}` },
    'GET /api/threads/:id': { path: `/api/threads/${ids.thread}` },
    'GET /api/threads/:id/source-edits': { path: `/api/threads/${ids.thread}/source-edits` },
    'GET /api/threads/:id/turn': { path: `/api/threads/${ids.thread}/turn`, status: 404 },
  }
}

/** A request for each DELETE route, children before the source and notebook that hold them. */
export function deletePaths(ids: Ids): Record<string, { path: string; status?: number }> {
  return {
    'DELETE /api/artifacts/:id/cards/:cardIndex/reviews/:reviewId': {
      path: `/api/artifacts/${ids.deck}/cards/0/reviews/${ids.review}`,
    },
    'DELETE /api/annotations/:id': { path: `/api/annotations/${ids.annotation}` },
    'DELETE /api/asides/:id': { path: `/api/asides/${ids.aside}` },
    'DELETE /api/study-log/:id': { path: `/api/study-log/${ids.studyLog}` },
    'DELETE /api/notebooks/:notebookId/books/:id/terms/:termId': {
      path: `/api/notebooks/default/books/bk/terms/${ids.term}`,
    },
    'DELETE /api/notebooks/:notebookId/books/:id/plan': {
      path: '/api/notebooks/default/books/bk/plan',
    },
    'DELETE /api/notebooks/:notebookId/cover': { path: '/api/notebooks/default/cover' },
    'DELETE /api/ingest/:job': { path: '/api/ingest/none', status: 404 },
    'DELETE /api/threads/:id': { path: `/api/threads/${ids.thread}` },
    'DELETE /api/artifacts/:id': { path: `/api/artifacts/${ids.quiz}` },
    'DELETE /api/explorers/:id': { path: `/api/explorers/${ids.explorer}` },
    'DELETE /api/podcasts/:id': { path: `/api/podcasts/${ids.podcast}` },
    'DELETE /api/sources/:id': { path: '/api/sources/bk' },
    'DELETE /api/notebooks/:notebookId': { path: '/api/notebooks/other' },
  }
}

/** Arguments for each read-only agent tool against the studied notebook. */
export function toolArgs(ids: Ids): Record<string, Record<string, unknown>> {
  return {
    sources: {},
    search: { query: 'platters' },
    read: { ref: `bk:${ids.file}` },
    list: { ref: 'bk:' },
    recent_changes: { source: 'notes' },
    read_explorer: { id: ids.explorer },
    book_toc: { source: 'bk' },
    list_annotations: {},
    list_study_log: {},
    list_review_history: {},
  }
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

type WriteRequest = { path: string; json: unknown; status?: number }

/** A request for each POST, PUT and PATCH route, and the status it gets from the studied notebook. */
export function writePaths(ids: Ids): Record<string, WriteRequest> {
  const nb = '/api/notebooks/default'
  const bk = `${nb}/books/bk`
  const thread = `/api/threads/${ids.thread}`
  return {
    'PUT /api/settings': { path: '/api/settings', json: { showThinking: true } },
    'POST /api/notebooks': { path: '/api/notebooks', json: { name: 'Third' }, status: 201 },
    'PATCH /api/notebooks/:notebookId': { path: nb, json: { name: 'Studied' } },
    'POST /api/notebooks/:notebookId/cover': {
      path: `${nb}/cover`,
      json: 'not an image',
      status: 400,
    },
    'POST /api/notebooks/:notebookId/overview/refresh': {
      path: `${nb}/overview/refresh`,
      json: {},
      status: 202,
    },
    'POST /api/notebooks/:notebookId/threads': { path: `${nb}/threads`, json: {}, status: 201 },
    'PATCH /api/threads/:id': { path: thread, json: { title: 'Disks' } },
    'POST /api/threads/:id/turn': { path: `${thread}/turn`, json: { text: 'Why two?' } },
    'POST /api/threads/:id/explorer-reports': {
      path: `${thread}/explorer-reports`,
      json: { toolCallId: 'call', status: 'ok', errors: [] },
      status: 409,
    },
    'POST /api/threads/:id/cancel': { path: `${thread}/cancel`, json: {} },
    'POST /api/artifacts/:id/attempts': {
      path: `/api/artifacts/${ids.quiz}/attempts`,
      json: { answers: [1], confidence: ['unsure'], typed: ['Two'] },
      status: 201,
    },
    'POST /api/artifacts/:id/missed-cards': {
      path: `/api/artifacts/${ids.quiz}/missed-cards`,
      json: { questions: [0] },
      status: 201,
    },
    'POST /api/artifacts/:id/cards/:cardIndex/review': {
      path: `/api/artifacts/${ids.deck}/cards/1/review`,
      json: { rating: 'good' },
    },
    'PUT /api/explorers/:id/state': {
      path: `/api/explorers/${ids.explorer}/state`,
      json: { state: { speed: 2 } },
    },
    'POST /api/notebooks/:notebookId/annotations': {
      path: `${nb}/annotations`,
      json: { sourceId: 'bk', block: ids.block, note: 'Check the inner one.' },
      status: 201,
    },
    'PATCH /api/annotations/:id': {
      path: `/api/annotations/${ids.annotation}`,
      json: { tags: ['disk', 'hardware'] },
    },
    'POST /api/notebooks/:notebookId/books/:id/asides': {
      path: `${bk}/asides`,
      json: { at: ids.cite, title: 'Platters', body: 'Both sides are used.' },
      status: 201,
    },
    'PUT /api/notebooks/:notebookId/books/:id/plan': {
      path: `${bk}/plan`,
      json: { finishBy: daysFromNow(60) },
    },
    'PUT /api/notebooks/:notebookId/books/:id/progress/:chapter': {
      path: `${bk}/progress/ch06`,
      json: { file: ids.file, scrollY: 40, block: ids.block },
    },
    'POST /api/notebooks/:notebookId/study-log': {
      path: `${nb}/study-log`,
      json: { kind: 'insight', title: 'Why two platters?', refs: [ids.cite] },
      status: 201,
    },
    'PATCH /api/study-log/:id': {
      path: `/api/study-log/${ids.studyLog}`,
      json: { note: 'Cleared up.' },
    },
    'POST /api/study-log/:id/undo': { path: `/api/study-log/${ids.studyLog}/undo`, json: {} },
    'POST /api/notebooks/:notebookId/books/:id/blocks/:block/fix': {
      path: `${bk}/blocks/${ids.block}/fix`,
      json: { text: 'Two platters, both sides.' },
    },
    'POST /api/notebooks/:notebookId/books/:id/fixes/:fixId/undo': {
      path: `${bk}/fixes/${ids.fix}/undo`,
      json: {},
    },
    'POST /api/notebooks/:notebookId/books/:id/flags/:flagId': {
      path: `${bk}/flags/none`,
      json: { status: 'accepted' },
      status: 404,
    },
    // The book has no page images to ask about, and the fake provider can't propose splits.
    'POST /api/notebooks/:notebookId/books/:id/blocks/:block/ask': {
      path: `${bk}/blocks/${ids.block}/ask`,
      json: {},
      status: 400,
    },
    'POST /api/notebooks/:notebookId/books/:id/chapters/:chapter/splits/propose': {
      path: `${bk}/chapters/06/splits/propose`,
      json: {},
      status: 400,
    },
    // The chapter already has sections, and the book has no PDF to re-extract from.
    'POST /api/notebooks/:notebookId/books/:id/chapters/:chapter/splits': {
      path: `${bk}/chapters/06/splits`,
      json: { splits: [] },
      status: 400,
    },
    'POST /api/notebooks/:notebookId/books/:id/chapters/:chapter/reextract': {
      path: `${bk}/chapters/06/reextract`,
      json: {},
      status: 400,
    },
    'POST /api/ingest': { path: '/api/ingest', json: {}, status: 400 },
    'POST /api/ingest/:job/add': { path: '/api/ingest/none/add', json: {}, status: 404 },
    'POST /api/ingest/:job/cancel': { path: '/api/ingest/none/cancel', json: {}, status: 404 },
    'POST /api/ingest/:job/extract': { path: '/api/ingest/none/extract', json: {}, status: 404 },
    'POST /api/notebooks/:notebookId/podcasts': {
      path: `${nb}/podcasts`,
      json: { title: 'Disks', scope: { query: 'disks' } },
      status: 503,
    },
    'POST /api/podcasts/:id/cancel': { path: `/api/podcasts/${ids.podcast}/cancel`, json: {} },
    'POST /api/podcasts/:id/retry': {
      path: `/api/podcasts/${ids.podcast}/retry`,
      json: {},
      status: 503,
    },
    'PATCH /api/sources/:id': { path: '/api/sources/notes', json: { editable: true } },
    'POST /api/source-edits/:id/undo': { path: `/api/source-edits/${ids.edit}/undo`, json: {} },
    'POST /api/sources/:id/index': { path: '/api/sources/notes/index', json: {} },
    // Only a repository Corvus cloned can be pulled, and clones refuse non-https addresses first.
    'POST /api/sources/:id/pull': { path: '/api/sources/notes/pull', json: {}, status: 400 },
    'POST /api/notebooks/:notebookId/sources/clone': {
      path: `${nb}/sources/clone`,
      json: { id: 'remote', url: 'http://127.0.0.1/repo.git' },
      status: 400,
    },
    'POST /api/notebooks/:notebookId/sources': {
      path: `${nb}/sources`,
      json: { id: 'papers', path: ids.folder },
      status: 201,
    },
    'POST /api/notebooks/:notebookId/sources/upload': {
      path: `${nb}/sources/upload`,
      json: { id: 'upload', name: 'notes.md', text: '# Notes\n\nTracks.\n' },
      status: 201,
    },
    // Website imports refuse the local network before fetching anything.
    'POST /api/notebooks/:notebookId/sources/website': {
      path: `${nb}/sources/website`,
      json: { id: 'site', url: 'http://127.0.0.1/' },
      status: 400,
    },
  }
}

/** Arguments for each agent tool that writes, run in this order after the read-only ones. */
export function writeToolArgs(ids: Ids): Record<string, Record<string, unknown>> {
  const section = `bk:${ids.file}`
  const card = { front: 'How many platters?', back: 'Two', citations: [ids.cite] }
  return {
    save_quiz: {
      title: 'Platters quiz',
      scope: { refs: [section] },
      questions: [
        {
          prompt: 'Platters?',
          choices: ['One', 'Two'],
          answer: 1,
          explanation: 'Two.',
          citations: [ids.cite],
        },
      ],
    },
    save_flashcards: { title: 'Platters deck', scope: { refs: [section] }, cards: [card] },
    rework_flashcard: { deck: ids.deck, card: 1, ...card },
    add_flashcards: {
      book: 'bk',
      cards: [{ front: 'Sides per platter?', back: 'Two', citations: [ids.cite] }],
    },
    render_explorer: {
      title: 'Platters',
      caption: 'Two platters',
      html: '<p>two</p>',
      cites: [ids.cite],
    },
    pin_aside: { book: 'bk', block: ids.block, title: 'Both sides', body: 'Each platter has two.' },
    record_recall: { section, outcome: 'solid', peeked: false },
    record_warmup: { section, questions: ['What spins?'] },
    save_key_terms: {
      book: 'bk',
      terms: [{ term: 'Spindle', definition: 'What the platters turn on.', cite: ids.cite }],
    },
    record_term_results: { book: 'bk', results: [{ term: 'Platter', result: 'muddled' }] },
    set_reading_plan: { source: 'bk', finish_by: daysFromNow(30) },
    log_study: { entries: [{ kind: 'insight', title: 'Two sides a platter', refs: [ids.cite] }] },
    edit_file: { ref: 'notes:notes.md', old: 'one', new: 'uno' },
    write_file: { ref: 'notes:todo.md', content: '- read ch06\n' },
    git: { source: 'notes', command: 'add', args: ['todo.md'] },
    create_podcast: { title: 'Disks', scope: { refs: [section] } },
  }
}
