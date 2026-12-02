export {
  BOOK_IGNORE,
  BOOK_ROLES,
  type BookFile,
  booksDirFor,
  checkBookFiles,
  checkBookPage,
  createBookSource,
  defaultExtractor,
  type ExtractorCommand,
  type ExtractSummary,
  extractPdf,
  type IngestJob,
  type IngestPdf,
  ingestDirFor,
  readBookFigure,
  readBookFiles,
  readIngestJob,
  removeBook,
  removeIngestJob,
  renderJobPages,
  runExtractorTool,
  writeBook,
  writeJobFile,
} from './books.ts'
export { createFolderSource } from './folder.ts'
export { createGitSource } from './git.ts'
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
