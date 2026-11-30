export {
  BOOK_IGNORE,
  BOOK_ROLES,
  type BookFile,
  booksDirFor,
  checkBookFiles,
  createBookSource,
  readBookFigure,
  readBookFiles,
  removeBook,
  writeBook,
} from './books.ts'
export { createFolderSource } from './folder.ts'
export { createGitSource } from './git.ts'
export {
  checkGuideFiles,
  createGuideSource,
  GUIDE_ROLES,
  type GuideFile,
  guidesDirFor,
  removeGuide,
  writeGuide,
} from './guides.ts'
export { resolveInside, roleFor } from './paths.ts'
export { blockRange, formatRef, parseRef, resolveBlock } from './refs.ts'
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
export {
  checkUpload,
  createFileSource,
  MAX_UPLOAD_BYTES,
  removeUpload,
  UPLOAD_EXTENSIONS,
  uploadsDirFor,
  writeUpload,
} from './uploads.ts'
