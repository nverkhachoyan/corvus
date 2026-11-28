export { createFolderSource } from './folder.ts'
export { createGitSource } from './git.ts'
export { resolveInside, roleFor } from './paths.ts'
export { formatRef, parseRef } from './refs.ts'
export type {
  Changes,
  Commit,
  Entry,
  LineRange,
  Ref,
  Role,
  Source,
  SourceConfig,
} from './types.ts'
