export const queryKeys = {
  status: ['status'] as const,
  threads: ['threads'] as const,
  thread: (id: string) => ['threads', id] as const,
  artifacts: ['artifacts'] as const,
  artifact: (id: string) => ['artifacts', id] as const,
  file: (baseRef: string) => ['file', baseRef] as const,
  directory: (ref: string) => ['directory', ref] as const,
  search: (query: string) => ['search', query] as const,
  guide: (id: string) => ['guides', id] as const,
} as const
