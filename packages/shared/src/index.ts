/**
 * The HTTP API contract between apps/server and apps/web. Types only: both sides use
 * `import type`, so nothing here exists at runtime.
 */

import type { ModelChoice, ResolvedModel } from './models.ts'

/** What a file is to the learner. A book's files are reference. */
export type Role = 'reference' | 'work' | 'progress'

/** Streamed chat events (same shape the providers emit). */
export type ChatEvent =
  | { type: 'session'; sessionId: string }
  /** The model the provider actually runs, as it reports it (e.g. `claude-opus-5-5`). */
  | { type: 'model'; model: string }
  | { type: 'text'; text: string }
  /**
   * The model's reasoning (often a summary of it), streamed as deltas. Never part of the answer's
   * text and never sent back as history. Stored merged into segments (M25).
   */
  | {
      type: 'thinking'
      text: string
      /** Length of the answer's text when the segment began; set by Corvus, not providers. */
      at?: number
      /** How long the segment lasted, until the next text or tool call; set by Corvus on storing. */
      durationMs?: number
    }
  | {
      type: 'tool_call'
      id: string
      name: string
      input: unknown
      /** Length of the answer's text when the call was made; set by Corvus, not providers. */
      at?: number
      /** When Corvus saw the call (epoch ms); set by Corvus, not providers. */
      startedAt?: number
    }
  | {
      type: 'tool_result'
      id: string
      output: string
      isError: boolean
      /** Time since the matching `tool_call`; set by Corvus, not providers. */
      durationMs?: number
    }
  /**
   * How much of a tool call's input the model has written so far, before the call itself arrives;
   * for progress only, and never stored. Providers that can't tell don't send it.
   */
  | { type: 'tool_input'; id: string; name: string; chars: number }
  | {
      type: 'done'
      status: 'completed' | 'interrupted' | 'failed'
      error?: string
      durationMs?: number
    }

/**
 * Server-sent events on POST /api/threads/:id/turn and GET /api/threads/:id/turn. Each SSE
 * `data:` line is one of these. A turn keeps running if the client disconnects; GET replays
 * its events so far and then streams the rest. POST /api/threads/:id/cancel stops it.
 */
export type TurnStreamEvent =
  | { type: 'user_message'; message: MessageDto }
  | { type: 'event'; event: ChatEvent }
  | { type: 'assistant_message'; message: MessageDto }
  | { type: 'error'; error: string }

/** A named workspace with its own sources, chats and library. */
export type NotebookDto = {
  id: string
  name: string
  createdAt: string
  sources: number
  chats: number
  /** Quizzes and decks. */
  artifacts: number
  /** Newest message, chat, quiz or deck in it; createdAt when it has none. */
  updatedAt: string
  /** The notebook's own default model (M19); null inherits the global default. */
  defaultModel: ModelChoice | null
  /** The cover image's versioned URL (M20), or null when it has none. */
  coverUrl: string | null
}

/** The largest cover image POST /api/notebooks/:id/cover takes (M20). */
export const MAX_COVER_BYTES = 5 * 1024 * 1024

/** GET /api/notebooks/:id/overview (M20): a short model-written overview of the sources. */
export type NotebookOverviewDto = {
  /** The overview: 3–4 plain sentences with key terms in **bold**; null before the first one. */
  text: string | null
  /** An overview is being written now. */
  writing: boolean
  /** The sources (or a book's version) changed since `text` was written. */
  stale: boolean
  /** False when no installed provider can write one; the home leaves it out. */
  available: boolean
  createdAt: string | null
}

/** One "pick up where you left off" row on the notebook home (M20). */
export type PickUpRowDto =
  | {
      kind: 'continue'
      /** "Continue: Ch. 6 §9 The statx() System Call" */
      label: string
      /** "4 of 12 sections opened" */
      detail: string | null
      bookId: string
      chapter: string
      /** The section's slug, or null for the chapter's contents. */
      section: string | null
      block: string | null
      /** Sections of the chapter opened so far, 0–1. */
      progress: number
    }
  | {
      kind: 'tagged'
      /** "3 passages tagged #confused" */
      label: string
      detail: string | null
      tag: string
      count: number
      /** The book with most of them, opened with its notes filtered to the tag. */
      bookId: string
    }
  | {
      kind: 'repo'
      /** "sysprog: 2 uncommitted · 3 commits this week" */
      label: string
      detail: string | null
      sourceId: string
      uncommitted: number
      commitsThisWeek: number
    }
  | {
      kind: 'studyLog'
      /** "3 open misconceptions · 2 exercises in progress" */
      label: string
      detail: string | null
      misconceptions: number
      exercises: number
    }
  | {
      kind: 'review'
      /** 'Quiz "Ch. 6 (v2)" · last taken 4d ago' */
      label: string
      detail: string | null
      artifactId: string
      reason: 'new' | 'due' | 'stale'
    }

/** GET /api/notebooks/:id/home (M20): pick-up rows and suggested prompts from the notebook's state. */
export type NotebookHomeDto = {
  /** At most 4, most useful first. */
  rows: PickUpRowDto[]
  /** Prompts for the chat's suggestion chips; empty when nothing in particular applies. */
  suggestions: string[]
}

/** POST /api/notebooks. Without an id, one is made from the name. */
export type CreateNotebookRequest = { name: string; id?: string }

/** PATCH /api/notebooks/:id */
export type UpdateNotebookRequest = { name?: string; defaultModel?: ModelChoice | null }

/** GET and PUT /api/settings (M19). A PUT sends the fields it changes. */
export type SettingsDto = {
  /** The global default model; null is the first installed provider. */
  defaultModel: ModelChoice | null
  /** The global default as it resolves against what is installed now. */
  resolved: ResolvedModel | null
  /** Whether answers show the model's reasoning (M25); it is stored either way. */
  showThinking: boolean
}

export type UpdateSettingsRequest = { defaultModel?: ModelChoice | null; showThinking?: boolean }

export type SourceDto = {
  id: string
  /**
   * `file` is an uploaded file: Corvus keeps a copy, and `file` names it. `book` is a book
   * Corvus keeps: a transcription split into sections, never rewritten.
   */
  kind: 'git' | 'folder' | 'file' | 'book'
  rootPath: string
  roles: { glob: string; role: Role }[]
  ignore: string[]
  lastIndexedAt: string | null
  files: number
  chunks: number
  git: {
    branch: string | null
    head: string | null
    uncommitted: number
    /**
     * Uncommitted paths with their two-letter porcelain status (` M`, `??`, `A `…), at
     * most 500. An untracked folder is one entry ending in `/`.
     */
    changes: { path: string; status: string }[]
  } | null
  /** The one file of a `file` source, as its ref path (`<id>:<path>`). */
  file: { path: string; bytes: number } | null
  /** A `book` source's title and chapters, from its `book.yaml`. */
  book: { title: string; chapters: { id: string; title: string }[] } | null
  watching: boolean
  /**
   * Whether the agent may edit its files: git and folder sources are editable unless turned
   * off; books and uploads never are.
   */
  editable: boolean
}

export type UpdateSourceRequest = { editable: boolean }

/** An edit the agent made to a file in a git or folder source; undone ones stay listed. */
export type SourceEditDto = {
  id: string
  sourceId: string
  path: string
  /** Whether the edit created the file. */
  created: boolean
  added: number
  removed: number
  createdAt: string
  undoneAt: string | null
}

/** An edit with the file's text before (null when it created the file) and after. */
export type SourceEditDetailDto = SourceEditDto & { before: string | null; after: string }

export type BookSectionDto = {
  /** The section's file in the book, e.g. `ch06/01-disks-and-disk-partitions.md`. */
  file: string
  slug: string
  title: string
  /** The id of its heading's block, e.g. `b3c91e0`. */
  block: string
  /** Printed pages it covers, e.g. `248–250`. */
  pages: string | null
  /** The `<a id>` anchors in it, so `#anchor` links resolve to the right section. */
  anchors: string[]
  /** True when the section boundary and label were chosen for a chapter without `##` headings. */
  generated?: boolean
}

export type BookChapterDto = {
  /** `ch06` */
  id: string
  title: string
  /** The id of its title's block. */
  block: string
  pages: string | null
  /** The front matter (title, source note, contents, opening paragraphs), not a section. */
  front: string
  /** `<a id>` anchors in the front matter, such as the chapter title's. */
  anchors?: string[]
  sections: BookSectionDto[]
}

/** GET /api/notebooks/:nb/books/:id: a book Corvus keeps, from its `book.yaml`. */
export type BookDto = {
  id: string
  title: string
  author: string
  /** Added from a PDF, so a chapter can be extracted again. */
  fromPdf: boolean
  chapters: BookChapterDto[]
}

/**
 * GET /api/notebooks/:nb/books/:id/asides?chapter=ch06: Corvus's additions to a book, each hung
 * from one of its blocks and never written into it.
 */
export type AsideDto = {
  id: string
  bookId: string
  /** The block it hangs from, e.g. `b5d20aa`. */
  block: string
  /** The section file it shows in: where its block is now, else where it was. */
  file: string
  scope: 'paragraph' | 'section' | 'chapter'
  /** `update`: newer than the book. */
  kind: 'explain' | 'update'
  title: string
  /** Short Markdown; book refs name blocks (`sysprog-book:ch06/01-x.md#b5d20aa`). */
  body: string
  /** The book blocks it cites, its own block first. */
  cites: string[]
  outside: { title: string; url: string; by: string | null }[]
  /** The built explorer it mounts, or null; gone when the explorer is deleted. */
  explorer: { id: string; title: string; caption: string; kitVersion: string } | null
  /** The chat it was pinned from, when there was one and it still exists. */
  sourceThreadId: string | null
  createdAt: string
  createdBy: string
  /** A block it cites has changed or is gone since it was written. */
  stale: boolean
  /** Its own block is gone: it shows at the top of its section. */
  missing: boolean
}

/**
 * POST /api/notebooks/:nb/books/:id/asides: pins an aside to a block. `at` is a block id
 * (`b5d20aa`) or a ref into the book (`book:ch06/01-x.md#L20-28`), which pins to the block that
 * holds its first line.
 */
export type CreateAsideRequest = {
  at: string
  title: string
  body: string
  kind?: 'explain' | 'update'
  explorerId?: string | null
  sourceThreadId?: string | null
}

/** Where a new aside was pinned. */
export type CreateAsideResponse = { id: string; bookId: string; block: string; file: string }

/**
 * GET /api/notebooks/:nb/annotations?source=&chapter=&tag=: the learner's tags and notes on
 * blocks of a book (M16), in book order within a file, newest file first.
 */
export type AnnotationDto = {
  id: string
  sourceId: string
  /** The section file its block is in now (else where it was). */
  path: string
  block: string
  /** Words selected inside the block, or null for the whole block. */
  quote: string | null
  tags: string[]
  /** Short Markdown, or empty. */
  note: string
  createdAt: string
  updatedAt: string
  /** The block's text changed since, or it is gone. */
  stale: boolean
}

/** POST /api/notebooks/:nb/annotations */
export type CreateAnnotationRequest = {
  sourceId: string
  block: string
  quote?: string | null
  tags?: string[]
  note?: string
}

/** PATCH /api/annotations/:id: only the fields given change. */
export type UpdateAnnotationRequest = { tags?: string[]; note?: string; quote?: string | null }

/** GET /api/notebooks/:nb/annotations/tags: each tag in use, with how many blocks carry it. */
export type TagCountDto = { tag: string; count: number }

export const STUDY_LOG_KINDS = ['misconception', 'insight', 'exercise', 'decision'] as const
export type StudyLogKind = (typeof STUDY_LOG_KINDS)[number]
export const MISCONCEPTION_STATUSES = ['open', 'resolved'] as const
export const EXERCISE_STATUSES = ['todo', 'in_progress', 'done', 'skipped'] as const
export type StudyLogStatus =
  | (typeof MISCONCEPTION_STATUSES)[number]
  | (typeof EXERCISE_STATUSES)[number]

export type StudyLogSnapshot = {
  title: string
  body: string
  status: StudyLogStatus | null
  sourceId: string | null
  chapter: string | null
  exercise: string | null
  refs: string[]
  resolvedAt: string | null
}

export type StudyLogHistoryItem = {
  at: string
  status: StudyLogStatus | null
  note?: string
  threadId?: string | null
  /** The fields this change replaced; absent on the entry's creation. */
  prev?: StudyLogSnapshot
}

/** GET /api/notebooks/:nb/study-log: what the learner struggled with, worked out and decided. */
export type StudyLogEntryDto = StudyLogSnapshot & {
  id: string
  kind: StudyLogKind
  threadId: string | null
  history: StudyLogHistoryItem[]
  createdAt: string
  updatedAt: string
}

export type StudyLogQuery = {
  source?: string
  chapter?: string
  kind?: StudyLogKind
  status?: StudyLogStatus
  q?: string
  dueRecheck?: boolean
}

/** POST /api/notebooks/:nb/study-log */
export type CreateStudyLogRequest = {
  kind: StudyLogKind
  title: string
  body?: string
  status?: StudyLogStatus | null
  sourceId?: string | null
  chapter?: string | null
  exercise?: string | null
  refs?: string[]
}

/** PATCH /api/study-log/:id: only the fields given change. */
export type UpdateStudyLogRequest = Partial<Omit<CreateStudyLogRequest, 'kind'>> & {
  note?: string
}

/** POST /api/study-log/:id/undo: the entry as reverted, or null when undo deleted it. */
export type UndoStudyLogResponse = { entry: StudyLogEntryDto | null }

/**
 * GET /api/notebooks/:nb/books/:id/progress: where the learner is in each chapter of a book,
 * most recently read first, the same on every device.
 */
export type ReadingProgressDto = {
  chapter: string
  /** The section file read last in this chapter. */
  lastFile: string | null
  /** The top visible block when it was saved. */
  block: string | null
  /** Sections opened, in the order first opened. */
  opened: string[]
  /** Scroll offset per section file, in pixels. */
  scroll: Record<string, number>
  updatedAt: string
}

/** PUT /api/notebooks/:nb/books/:id/progress/:chapter: a visit to `file`, or a scroll in it. */
export type SaveProgressRequest = { file: string; scrollY?: number; block?: string | null }

/**
 * GET /api/notebooks/:nb/books/:id/flags?chapter=ch06: checks the PDF extractor's run failed
 * on a block (or a page) of a book from a PDF.
 */
export type BookFlagDto = {
  id: string
  chapter: string
  /** The block it's on, null for the page as a whole. */
  block: string | null
  /** The section file its block is in now; null when it's gone or the flag is on a page. */
  file: string | null
  kind: string
  reason: string
  /** 1-based page of the PDF. */
  pdfPage: number
  /** The page image's path inside the book (`flags/ch06/page-012.png`). */
  image: string | null
  status: 'open' | 'accepted' | 'fixed'
  /** Its block's text has changed since it was flagged. */
  stale: boolean
  /** The agent pass's accepted edit of its page, as the page's Markdown before and after. */
  agentEdit: { model: string | null; oldText: string; newText: string } | null
}

/**
 * GET /api/notebooks/:nb/books/:id/fixes?chapter=: a person's saved fixes of a chapter, oldest
 * first. POST …/fixes/:fix/undo puts the extracted text back.
 */
export type BookFixDto = {
  id: string
  chapter: string
  /** The block the fix wrote (for a join, the joined block). */
  block: string
  /** The section file the block is in now; null when the block is gone. */
  file: string | null
  createdAt: string
}

/**
 * POST /api/notebooks/:nb/books/:id/blocks/:block/fix: a person's new text for a block. With
 * `joinAbove`, the text replaces the block and the one above it, joined into one (a paragraph the
 * PDF broke in two); the joined block keeps the upper block's id.
 */
export type BlockFixRequest = { text: string; joinAbove?: boolean }

/**
 * POST /api/notebooks/:nb/books/:id/blocks/:block/ask: the agent redoes a block from its page
 * image. The provider must take images; without one, the first available that does.
 */
export type BlockAskRequest = { provider?: string; model?: string }

/** The agent's block, under the wording check; a proposal, nothing is saved. */
export type BlockAnswerDto = {
  ok: boolean
  /** Why the wording check refused it. */
  reasons: string[]
  changed: boolean
  text: string
}

/** A proposed or applied section split point for a chapter without `##` headings. */
export type SectionSplitDto = {
  /** Block id (`b7f3a2c`) where the section starts. */
  block: string
  /** Plain section label stored in `book.yaml`. */
  title: string
}

/** POST /api/notebooks/:nb/books/:id/chapters/:chapter/splits/propose */
export type ChapterSplitProposeRequest = { provider?: string; model?: string }

/** Proposed section splits for a headingless chapter; nothing is written yet. */
export type ChapterSplitProposalDto = {
  splits: SectionSplitDto[]
  model: string | null
  costUsd: number | null
}

/** POST /api/notebooks/:nb/books/:id/chapters/:chapter/splits (empty resets to one section). */
export type ChapterSplitApplyRequest = { splits: SectionSplitDto[] }

/** The resulting sections after applying or resetting custom splits on a chapter. */
export type ChapterSplitResultDto = {
  chapter: string
  sections: BookSectionDto[]
}

export type PodcastCapabilityDto = {
  available: boolean
  reason: string | null
}

export type StatusDto = {
  sources: SourceDto[]
  providers: ProviderDto[]
  /** What a new chat in this notebook starts on: notebook default → global → first installed. */
  defaultModel: ResolvedModel | null
  /** Optional capability flags (e.g., whether podcast TTS + ffmpeg are available). */
  capabilities?: {
    podcast: PodcastCapabilityDto
  }
}

export type ProviderDto = {
  id: string
  label: string
  available: boolean
  detail: string
  models: ModelOptionDto[]
  /** Why fast mode can't be used with this provider at all, when the provider knows. */
  fastModeUnavailable?: string
  /** It takes page images (the PDF agent pass). */
  images?: boolean
}

/**
 * A model choice a provider accepts. `default` means "don't pass a model": the provider's
 * own configuration decides (for Claude Code, the user's CLI setting).
 */
export type ModelOptionDto = {
  id: string
  label: string
  note?: string
  /** The concrete model this choice runs, when the provider can tell (e.g. `claude-opus-5-5`). */
  resolved?: string
  /** Effort levels the model accepts (e.g. low…max); absent when it has no effort control. */
  efforts?: string[]
  /** Whether the model supports fast mode (faster output at a higher cost). */
  fastMode?: boolean
}

export type AddSourceRequest = {
  id: string
  path: string
  kind?: 'git' | 'folder'
  ignore?: string[]
  roles?: { glob: string; role: Role }[]
}

/** POST /api/sources/upload: one Markdown file (.md, .markdown, .mdx, at most 512 KB). */
export type UploadSourceRequest = {
  id: string
  /** The file's name, without folders; the copy is stored and cited under it. */
  name: string
  text: string
}

/** POST /api/notebooks/:id/sources/website: a website's pages imported as a book. */
export type WebsiteSourceRequest = {
  id: string
  /** An http(s) page: a long page split at its `<h1>`s, or a contents page whose links are read. */
  url: string
  /** The book's title; the page's title when left out. */
  title?: string
}

export type WebsiteSourceResult = {
  source: SourceDto
  chapters: number
  /** Pages and images that couldn't be fetched, and anything else left out. */
  warnings: string[]
}

export type IndexResultDto = {
  added: number
  updated: number
  removed: number
  unchanged: number
  chunks: number
  durationMs: number
}

export type FileDto = {
  ref: string
  sourceId: string
  path: string
  /** Whole file text (subject to the source's size limit). The client highlights `range`. */
  text: string
  totalLines: number
  range: { start: number; end: number } | null
}

export type ListEntryDto = { name: string; path: string; kind: 'dir' | 'file'; size?: number }
export type ListDto = { ref: string; entries: ListEntryDto[] }

export type SearchHitDto = {
  ref: string
  sourceId: string
  path: string
  startLine: number
  endLine: number
  heading: string | null
  role: Role
  snippet: string
  score: number
}

export type ThreadDto = {
  id: string
  notebookId: string
  title: string | null
  provider: string | null
  /** The model option chosen for this thread; null means `default`. */
  model: string | null
  /** The effort level chosen for this thread; null means the provider's default. */
  effort: string | null
  fastMode: boolean
  createdAt: string
  /** Time of the newest message, or createdAt. */
  updatedAt: string
  /** A turn is running on the server. Attach with GET /api/threads/:id/turn. */
  running: boolean
}

export type MessageDto = {
  id: number
  threadId: string
  role: 'user' | 'assistant'
  content: string
  /** tool_call / tool_result events of an assistant turn. */
  events: ChatEvent[]
  /** For assistant messages, the model that produced it as the provider reported it. */
  model: string | null
  /** For assistant messages, the effort and fast-mode settings the turn was run with. */
  effort: string | null
  fastMode: boolean
  createdAt: string
}

export type ThreadDetailDto = { thread: ThreadDto; messages: MessageDto[] }

/** One problem a built explorer hit while it first rendered. */
export type ExplorerError = {
  /** `error`, `rejection`, `csp` or `resource`. */
  kind: string
  message: string
  /** Line and column in the agent's HTML, when known. */
  line?: number
  col?: number
}

/** What the browser saw when a built explorer first rendered. */
export type ExplorerReport = {
  /** `empty`: no errors, but nothing visible was drawn. */
  status: 'ok' | 'errors' | 'empty'
  errors: ExplorerError[]
  at: string
}

/** GET /api/explorers/:id: a built explorer the agent wrote with render_explorer. */
export type ExplorerDto = {
  id: string
  threadId: string | null
  title: string
  caption: string
  html: string
  /** Refs the explorer models, checked when it was saved; empty for general knowledge. */
  cites: string[]
  /** The kit (`/kit/<version>/`) it was written against and keeps loading. */
  kitVersion: string
  /** An earlier explorer this one fixes or revises. */
  replaces: string | null
  /** The explorer's last `corvus.saveState()`, or null. */
  state: unknown
  report: ExplorerReport | null
  createdAt: string
}

/** Where an explorer is pinned: an aside in a book that mounts it. */
export type ExplorerPinDto = { asideId: string; bookId: string; block: string; file: string }

/**
 * GET /api/notebooks/:nb/explorers: the notebook's saved built explorers, newest first, for the
 * Library. One that rendered with errors or that a later explorer replaced is left out.
 */
export type ExplorerSummaryDto = {
  id: string
  threadId: string | null
  title: string
  caption: string
  cites: string[]
  createdAt: string
  pins: ExplorerPinDto[]
}

/** PUT /api/explorers/:id/state */
export type ExplorerStateRequest = { state: unknown }

/**
 * POST /api/threads/:id/explorer-reports, from the browser while the turn that called
 * render_explorer is running. `toolCallId` is the `tool_call` event's id.
 */
export type ExplorerReportRequest = {
  toolCallId: string
  status: ExplorerReport['status']
  errors: ExplorerError[]
}

export type CreateThreadRequest = {
  provider?: string
  model?: string
  effort?: string
  fastMode?: boolean
}

export type UpdateThreadRequest = {
  title: string
}
/**
 * `model` is a ModelOptionDto id and `effort` one of its `efforts`; both are saved on the
 * thread (`default` clears either). `fastMode` is saved too.
 */
export type TurnRequest = {
  text: string
  provider?: string
  model?: string
  effort?: string
  fastMode?: boolean
  /**
   * Answer the thread's last question again instead of storing `text` as a new one: a question
   * whose turn ended before any answer was saved, or (regenerating) one already answered, whose
   * new answer is stored as a further version after the others. Of consecutive answers, only the
   * latest counts as the conversation's history.
   */
  retry?: boolean
  /** Sent from the Reader's side chat (M17): what is open beside it, for the agent. */
  reading?: ReadingContext
  /** Sent from the companion beside Review (M18): the quiz or deck and what is on screen. */
  review?: ReviewContext
}

/** The book, chapter and section open in the Reader, and the paragraph in view. */
export type ReadingContext = {
  bookId: string
  chapter: string
  /** The section's file, e.g. `ch06/01-disks.md`; absent on a chapter's contents page. */
  section?: string | null
  block?: string | null
}

/**
 * The quiz or deck open in Review and the question or card on screen. Only what the screen shows
 * goes with it: a question's answer once it was checked, a card's back once it was turned.
 */
export type ReviewContext = {
  artifactId: string
  /** The question or card on screen, by its index in the artifact; absent on the cover or results. */
  item?: number | null
  /** The choice picked on the question on screen, by its index in the question. */
  answer?: number | null
  /** The answer is showing: the question was checked, or the card turned. */
  revealed?: boolean
}

/** Every non-2xx response has this body. */
export type ApiError = { error: string }

/* Quizzes and flashcards (milestone 3) */

export type ArtifactKind = 'quiz' | 'flashcards'

/** What an artifact was generated from, as the agent resolved the request. */
export type ArtifactScope = {
  /** Files or line ranges the material came from (`source:path#Lx-y`). */
  refs?: string[]
  /** A commit SHA or date the work was taken since (e.g. "this week"). */
  changesSince?: string
  /** A topic or search query. */
  query?: string
}

export type QuizQuestion = {
  prompt: string
  choices: string[]
  /** 0-based index into `choices`. */
  answer: number
  explanation: string
  /** Refs that ground the question. */
  citations: string[]
  /** Study log entries the question re-checks. */
  studyLogIds?: string[]
}

export type Flashcard = {
  front: string
  back: string
  citations: string[]
  studyLogIds?: string[]
}

export type QuizPayload = { questions: QuizQuestion[] }
export type FlashcardsPayload = { cards: Flashcard[] }

/** A file an artifact used, at the version it had when the artifact was saved. */
export type ProvenanceDto = {
  sourceId: string
  path: string
  version: string
  /** Current live version on disk, or null when missing/unavailable. */
  currentVersion?: string | null
  /** True when the live file changed or disappeared since the artifact was saved. */
  stale?: boolean
  /** True when the cited source or file no longer exists on disk. */
  missing?: boolean
}

export type AttemptDto = {
  id: number
  /**
   * Per item: the chosen choice for a quiz question, or 1 (knew it) / 0 (again) for a flashcard;
   * null when skipped.
   */
  answers: (number | null)[]
  /** Fraction correct (or known), 0–1. */
  score: number
  createdAt: string
  /** Artifact revision this attempt was taken against (1-based). */
  revision?: number
}

export type ArtifactSummaryDto = {
  id: string
  kind: ArtifactKind
  title: string
  scope: ArtifactScope
  /** Questions or cards. */
  itemCount: number
  /** The model that generated it as the provider reported it, or `unknown`. */
  model: string
  notebookId: string
  /** The chat thread that generated it, if it still exists. */
  threadId: string | null
  createdAt: string
  /** When the artifact was last regenerated in place, or null if never regenerated. */
  updatedAt?: string | null
  /** 1-based revision incremented each time the artifact is regenerated in place. */
  revision?: number
  /** How many distinct files it cites. */
  files: number
  /** How many cited files changed or disappeared since generation. */
  staleFiles?: number
  attemptCount: number
  lastScore: number | null
  /** For flashcard decks: how many cards are currently due (including new cards). */
  dueCount?: number
  /** For flashcard decks: earliest future due time across scheduled cards, if any. */
  nextDueAt?: string | null
}

export type ArtifactContent =
  | { kind: 'quiz'; payload: QuizPayload }
  | { kind: 'flashcards'; payload: FlashcardsPayload }

export type ArtifactDto = Omit<ArtifactSummaryDto, 'kind'> &
  ArtifactContent & {
    provenance: ProvenanceDto[]
    /** Newest first. */
    attempts: AttemptDto[]
  }

/** A quiz attempt or a full pass through a deck; see `AttemptDto.answers`. */
export type SubmitAttemptRequest = { answers: (number | null)[] }

/* FSRS spaced repetition for flashcard decks */

export const FSRS_RATINGS = ['again', 'hard', 'good', 'easy'] as const
export type FsrsRating = (typeof FSRS_RATINGS)[number]

export type FsrsCardState = 'new' | 'learning' | 'review' | 'relearning'

export type FlashcardScheduleDto = {
  artifactId: string
  cardIndex: number
  state: FsrsCardState
  dueAt: string
  stability: number
  difficulty: number
  scheduledDays: number
  learningSteps: number
  reps: number
  lapses: number
  lastReviewAt: string | null
  isDue: boolean
}

export type FlashcardRatingPreviewDto = {
  dueAt: string
  intervalMs: number
}

export type FlashcardRatingPreviewsDto = Record<FsrsRating, FlashcardRatingPreviewDto>

export type DueFlashcardDto = {
  artifactId: string
  deckTitle: string
  cardIndex: number
  card: Flashcard
  schedule: FlashcardScheduleDto
  previews: FlashcardRatingPreviewsDto
}

export type DueQueueDto = {
  dueCount: number
  newCount: number
  learningCount: number
  reviewCount: number
  totalCards: number
  /** Earliest future due timestamp across non-due cards, or null when none are scheduled ahead. */
  nextDueAt: string | null
  items: DueFlashcardDto[]
}

/** POST /api/artifacts/:id/cards/:cardIndex/review */
export type ReviewFlashcardRequest = { rating: FsrsRating }

export type ReviewFlashcardResponse = {
  schedule: FlashcardScheduleDto
  previews: FlashcardRatingPreviewsDto
}

/** One taggable file or book section in a notebook (for `@` mentions in the chat composer). */
export type NotebookFileDto = {
  /** Full Corvus ref: `source:path` (e.g. `sysprog:ch6/load_buf.c`). */
  ref: string
  sourceId: string
  sourceKind: SourceDto['kind']
  path: string
  /** Section title for book sections, null for regular files. */
  title: string | null
  /** Short location hint for book sections (e.g. `Ch. 6 · p. 281`), null otherwise. */
  detail: string | null
}

/* Podcasts: two-host audio overviews (issue #8) */

export const PODCAST_STATUSES = [
  'queued',
  'scripting',
  'synthesizing',
  'stitching',
  'ready',
  'failed',
  'cancelled',
] as const
export type PodcastStatus = (typeof PODCAST_STATUSES)[number]

export const PODCAST_LENGTHS = ['short', 'standard', 'deep'] as const
export type PodcastLength = (typeof PODCAST_LENGTHS)[number]

export const PODCAST_VOICES = [
  'Callirrhoe',
  'Umbriel',
  'Aoede',
  'Zubenelgenubi',
  'Sulafat',
  'Achird',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
] as const
export type PodcastVoice = (typeof PODCAST_VOICES)[number]

export type PodcastSpeakerConfig = {
  /** Speaker alias used in the generated script and multiSpeakerVoiceConfig. */
  speaker: 'Host1' | 'Host2'
  /** Display name shown in the UI transcript. */
  name: string
  voice: PodcastVoice
}

export type PodcastOptions = {
  length: PodcastLength
  focus?: string
  speakers: [PodcastSpeakerConfig, PodcastSpeakerConfig]
}

export type PodcastTurn = {
  speaker: 'Host1' | 'Host2'
  /** What is said, with performance markup (`<laugh>`, `|mhm|`): see `podcast-markup.ts`. */
  text: string
  citations?: string[]
}

export type PodcastChapter = {
  title: string
  turnIndex: number
  /** Approximate start offset in seconds computed from synthesized chunk durations. */
  startSec?: number
}

export type PodcastScript = {
  title: string
  summary: string
  chapters: PodcastChapter[]
  turns: PodcastTurn[]
}

export type PodcastSummaryDto = {
  id: string
  notebookId: string
  threadId: string | null
  title: string
  status: PodcastStatus
  stageDetail: string | null
  progressDone: number
  progressTotal: number
  scope: ArtifactScope
  options: PodcastOptions
  durationSec: number | null
  bytes: number | null
  model: string | null
  ttsModel: string | null
  error: string | null
  files: number
  staleFiles: number
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export type PodcastDto = PodcastSummaryDto & {
  script: PodcastScript | null
  provenance: ProvenanceDto[]
  audioUrl: string | null
}

export type CreatePodcastRequest = {
  title?: string
  scope: ArtifactScope
  length?: PodcastLength
  focus?: string
  voices?: [PodcastVoice, PodcastVoice]
  threadId?: string | null
}

export type RetryPodcastRequest = {
  regenerateScript?: boolean
}
