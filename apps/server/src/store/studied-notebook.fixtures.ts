import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { reviewFlashcard } from '../artifacts/fsrs.ts'
import { addAttempt, saveArtifact } from '../artifacts/store.ts'
import { createAnnotation, saveProgress } from '../books/annotations.ts'
import { createAside } from '../books/asides.ts'
import { buildBook } from '../books/build.ts'
import { setReadingPlan } from '../books/plans.ts'
import { recordRecall } from '../books/recalls.ts'
import { fileBlocks } from '../books/split.ts'
import { saveTerms } from '../books/terms.ts'
import { recordWarmup } from '../books/warmups.ts'
import { addMessage, createThread } from '../chat/threads.ts'
import { insertExplorer } from '../explorers.ts'
import { createApp } from '../http/app.ts'
import { indexSource } from '../index/indexer.ts'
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

/** A notebook with rows in every table a learner fills: a book, a repo, chat, explorers, decks, quizzes, recalls, plans. */
export async function studiedNotebook(db = openMemoryDb()) {
  const dataDir = await tempDir('corvus-studied-')
  const app = createApp({
    db,
    providers: [],
    watchers: new Map(),
    startWatcher: async () => {},
    booksDir: join(dataDir, 'books'),
    uploadsDir: join(dataDir, 'uploads'),
    notebooksDir: join(dataDir, 'notebooks'),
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
    payload: { cards: [{ front: 'Platters?', back: 'Two', citations: [cite] }] },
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
    },
  }
}

type Ids = Awaited<ReturnType<typeof studiedNotebook>>['ids']

/** A request for each GET route, and the status it gets from the studied notebook. */
export function routePaths(ids: Ids): Record<string, { path: string; status?: number }> {
  const nb = '/api/notebooks/default'
  const bk = `${nb}/books/bk`
  return {
    'GET /api/artifacts/:id': { path: `/api/artifacts/${ids.quiz}` },
    'GET /api/artifacts/:id/missed-cards': { path: `/api/artifacts/${ids.quiz}/missed-cards` },
    'GET /api/artifacts/:id/progress': { path: `/api/artifacts/${ids.deck}/progress` },
    'GET /api/build': { path: '/api/build' },
    'GET /api/explorers/:id': { path: `/api/explorers/${ids.explorer}` },
    'GET /api/files': { path: `/api/files?ref=${encodeURIComponent(`bk:${ids.file}`)}` },
    // PDF ingest jobs live on disk, and the app here runs without an ingest runner.
    'GET /api/ingest': { path: '/api/ingest', status: 503 },
    'GET /api/ingest/:job': { path: '/api/ingest/none', status: 503 },
    'GET /api/ingest/:job/pages/:page': { path: '/api/ingest/none/pages/1', status: 503 },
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
    'GET /api/notebooks/:notebookId/books/:id/warmups': { path: `${bk}/warmups` },
    'GET /api/notebooks/:notebookId/cover': { path: `${nb}/cover`, status: 404 },
    'GET /api/notebooks/:notebookId/explorers': { path: `${nb}/explorers` },
    'GET /api/notebooks/:notebookId/files': { path: `${nb}/files` },
    'GET /api/notebooks/:notebookId/flashcards/due': { path: `${nb}/flashcards/due` },
    'GET /api/notebooks/:notebookId/home': { path: `${nb}/home` },
    'GET /api/notebooks/:notebookId/overview': { path: `${nb}/overview` },
    'GET /api/notebooks/:notebookId/plans': { path: `${nb}/plans` },
    'GET /api/notebooks/:notebookId/podcasts': { path: `${nb}/podcasts` },
    'GET /api/notebooks/:notebookId/recalls/due': { path: `${nb}/recalls/due` },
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
    'DELETE /api/ingest/:job': { path: '/api/ingest/none', status: 503 },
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
    git: { source: 'notes', command: 'log' },
  }
}
