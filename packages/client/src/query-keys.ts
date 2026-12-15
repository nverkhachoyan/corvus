import type { StudyLogQuery } from '@corvus/shared/study-log'

// Notebook-wide lists carry the notebook id; items fetched by their global id don't.
// The prefix keys (`statuses`, `threadLists`, `artifactLists`) match every notebook's entry.
export const queryKeys = {
  notebooks: ['notebooks'] as const,
  settings: ['settings'] as const,
  providers: ['providers'] as const,
  build: ['build'] as const,
  statuses: ['status'] as const,
  status: (notebookId: string) => ['status', notebookId] as const,
  overviews: ['overview'] as const,
  overview: (notebookId: string) => ['overview', notebookId] as const,
  homes: ['home'] as const,
  home: (notebookId: string) => ['home', notebookId] as const,
  threadLists: ['threads', 'list'] as const,
  threads: (notebookId: string) => ['threads', 'list', notebookId] as const,
  thread: (id: string) => ['threads', id] as const,
  threadSourceEdits: (threadId: string) => ['sourceEdits', 'thread', threadId] as const,
  sourceEdit: (id: string) => ['sourceEdits', id] as const,
  artifactLists: ['artifacts', 'list'] as const,
  artifacts: (notebookId: string) => ['artifacts', 'list', notebookId] as const,
  artifact: (id: string) => ['artifacts', id] as const,
  // Under artifact(quizId) so a regenerated quiz refreshes which questions are in its deck.
  missedCards: (quizId: string) => ['artifacts', quizId, 'missed-cards'] as const,
  dueQueues: ['flashcards', 'due'] as const,
  dueQueue: (notebookId: string, artifactId?: string) =>
    ['flashcards', 'due', notebookId, artifactId ?? 'all'] as const,
  // Under dueQueues so every rating, undo and turn end that refreshes due queues refreshes it too.
  deckProgress: (artifactId: string) => ['flashcards', 'due', 'progress', artifactId] as const,
  // Under dueQueues for the same reason; the device's day is in it so the window moves at midnight.
  activityLists: ['flashcards', 'due', 'activity'] as const,
  activity: (notebookId: string, day: string) =>
    ['flashcards', 'due', 'activity', notebookId, day] as const,
  activityDay: (notebookId: string, date: string) =>
    ['flashcards', 'due', 'activity', notebookId, 'on', date] as const,
  passageCards: (notebookId: string, bookId: string) =>
    ['flashcards', 'due', 'passages', notebookId, bookId] as const,
  explorerLists: ['explorers', 'list'] as const,
  explorers: (notebookId: string) => ['explorers', 'list', notebookId] as const,
  explorer: (id: string) => ['explorers', id] as const,
  podcastLists: ['podcasts', 'list'] as const,
  podcasts: (notebookId: string) => ['podcasts', 'list', notebookId] as const,
  podcast: (id: string) => ['podcasts', id] as const,
  file: (baseRef: string) => ['file', baseRef] as const,
  notebookFileLists: ['notebookFiles'] as const,
  notebookFiles: (notebookId: string) => ['notebookFiles', notebookId] as const,
  directory: (ref: string) => ['directory', ref] as const,
  search: (notebookId: string, query: string) => ['search', notebookId, query] as const,
  book: (notebookId: string, id: string) => ['books', notebookId, id] as const,
  asideLists: ['asides'] as const,
  asides: (notebookId: string, bookId: string, chapter: string) =>
    ['asides', notebookId, bookId, chapter] as const,
  annotationLists: ['annotations'] as const,
  annotations: (notebookId: string, query: Record<string, string | undefined>) =>
    ['annotations', notebookId, query] as const,
  studyLogLists: ['studyLog'] as const,
  studyLog: (notebookId: string, query: StudyLogQuery) => ['studyLog', notebookId, query] as const,
  tags: (notebookId: string) => ['annotations', notebookId, 'tags'] as const,
  progress: (notebookId: string, bookId: string) => ['progress', notebookId, bookId] as const,
  recallLists: ['recalls'] as const,
  recalls: (notebookId: string, bookId: string) => ['recalls', notebookId, bookId] as const,
  dueRecalls: (notebookId: string) => ['recalls', 'due', notebookId] as const,
  planLists: ['plans'] as const,
  // The device's day is part of the key: a plan's share for today changes when the day turns.
  plans: (notebookId: string, day: string) => ['plans', notebookId, day] as const,
  warmupLists: ['warmups'] as const,
  warmups: (notebookId: string, bookId: string) => ['warmups', notebookId, bookId] as const,
  termLists: ['terms'] as const,
  terms: (notebookId: string, bookId: string) => ['terms', notebookId, bookId] as const,
  dueTerms: (notebookId: string) => ['terms', 'due', notebookId] as const,
  bookFlags: (notebookId: string, bookId: string, chapter: string) =>
    ['bookFlags', notebookId, bookId, chapter] as const,
  bookFixes: (notebookId: string, bookId: string, chapter: string) =>
    ['bookFixes', notebookId, bookId, chapter] as const,
  // PDF ingest jobs belong to the server, not a notebook.
  ingestJobs: ['ingest', 'list'] as const,
  ingestJob: (id: string) => ['ingest', id] as const,
} as const
