// Notebook-wide lists carry the notebook id; items fetched by their global id don't (ADR-0010).
// The prefix keys (`statuses`, `threadLists`, `artifactLists`) match every notebook's entry.
export const queryKeys = {
  notebooks: ['notebooks'] as const,
  settings: ['settings'] as const,
  providers: ['providers'] as const,
  statuses: ['status'] as const,
  status: (notebookId: string) => ['status', notebookId] as const,
  threadLists: ['threads', 'list'] as const,
  threads: (notebookId: string) => ['threads', 'list', notebookId] as const,
  thread: (id: string) => ['threads', id] as const,
  artifactLists: ['artifacts', 'list'] as const,
  artifacts: (notebookId: string) => ['artifacts', 'list', notebookId] as const,
  artifact: (id: string) => ['artifacts', id] as const,
  explorerLists: ['explorers', 'list'] as const,
  explorers: (notebookId: string) => ['explorers', 'list', notebookId] as const,
  explorer: (id: string) => ['explorers', id] as const,
  file: (baseRef: string) => ['file', baseRef] as const,
  directory: (ref: string) => ['directory', ref] as const,
  search: (notebookId: string, query: string) => ['search', notebookId, query] as const,
  book: (notebookId: string, id: string) => ['books', notebookId, id] as const,
  asideLists: ['asides'] as const,
  asides: (notebookId: string, bookId: string, chapter: string) =>
    ['asides', notebookId, bookId, chapter] as const,
  annotationLists: ['annotations'] as const,
  annotations: (notebookId: string, query: Record<string, string | undefined>) =>
    ['annotations', notebookId, query] as const,
  tags: (notebookId: string) => ['annotations', notebookId, 'tags'] as const,
  progress: (notebookId: string, bookId: string) => ['progress', notebookId, bookId] as const,
  bookFlags: (notebookId: string, bookId: string, chapter: string) =>
    ['bookFlags', notebookId, bookId, chapter] as const,
  // PDF ingest jobs belong to the server, not a notebook (ADR-0018).
  ingestJobs: ['ingest', 'list'] as const,
  ingestJob: (id: string) => ['ingest', id] as const,
} as const
