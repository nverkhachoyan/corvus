import { matchApiRoute } from '@corvus/shared/api-routes'
import type {
  ArtifactDto,
  ArtifactSummaryDto,
  AttemptDto,
  DeckProgressDto,
  DueFlashcardDto,
  DueQueueDto,
  FlashcardRatingPreviewsDto,
  FlashcardScheduleDto,
  FlashcardsPayload,
  FsrsRating,
  MissedCardsDto,
  PassageCardDto,
  QuizPayload,
  ReviewFlashcardRequest,
  ReviewFlashcardResponse,
  SubmitAttemptRequest,
} from '@corvus/shared/artifacts'
import type {
  AnnotationDto,
  AsideDto,
  BlockAnswerDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
  BookTermDto,
  CreateAnnotationRequest,
  CreateAsideRequest,
  CreateAsideResponse,
  DueRecallsResponse,
  DueTermsResponse,
  ReadingPlanDto,
  ReadingProgressDto,
  SaveProgressRequest,
  SectionRecallDto,
  SectionWarmupDto,
  UpdateAnnotationRequest,
} from '@corvus/shared/books'
import type { BuildDto } from '@corvus/shared/build'
import type {
  CreateThreadRequest,
  MessageDto,
  ThreadDetailDto,
  ThreadDto,
  TurnRequest,
  TurnStreamEvent,
  UpdateThreadRequest,
} from '@corvus/shared/chat'
import type { ExplorerDto, ExplorerSummaryDto } from '@corvus/shared/explorers'
import type {
  IngestAddRequest,
  IngestAddResult,
  IngestExtractRequest,
  IngestJobDto,
} from '@corvus/shared/ingest'
import { type ModelChoice, resolveModelChoice } from '@corvus/shared/models'
import type {
  CreateNotebookRequest,
  NotebookDto,
  NotebookFileDto,
  NotebookHomeDto,
  NotebookOverviewDto,
  StatusDto,
  UpdateNotebookRequest,
} from '@corvus/shared/notebooks'
import type {
  CreatePodcastRequest,
  PodcastCapabilityDto,
  PodcastDto,
  PodcastSummaryDto,
} from '@corvus/shared/podcasts'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SettingsDto, UpdateSettingsRequest } from '@corvus/shared/settings'
import type {
  AddSourceRequest,
  CloneSourceRequest,
  FileDto,
  IndexResultDto,
  ListDto,
  PullResultDto,
  SearchHitDto,
  SourceDto,
  SourceEditDetailDto,
  UpdateSourceRequest,
  UploadSourceRequest,
} from '@corvus/shared/sources'
import type { ActivityDayDetailDto, StudyActivityDto } from '@corvus/shared/study-activity'
import type {
  CreateStudyLogRequest,
  StudyLogEntryDto,
  UpdateStudyLogRequest,
} from '@corvus/shared/study-log'

const routeProblems: string[] = []

/** Requests since the last call that no server route matches or the fake doesn't handle. */
export function takeFakeApiRouteProblems(): string[] {
  return routeProblems.splice(0)
}

type RecordedCall = {
  method: string
  url: string
  pathname: string
  search: string
  body?: unknown
}

export type SseController = {
  stream: ReadableStream<Uint8Array>
  send: (event: TurnStreamEvent) => void
  close: () => void
  error: (err: unknown) => void
  readonly closed: boolean
}

export function createSseStream(): SseController {
  const encoder = new TextEncoder()
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null
  let closed = false
  const buffered: Uint8Array[] = []

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
      for (const chunk of buffered) {
        c.enqueue(chunk)
      }
      buffered.length = 0
      if (closed) {
        c.close()
      }
    },
    cancel() {
      closed = true
    },
  })

  return {
    stream,
    get closed() {
      return closed
    },
    send(event: TurnStreamEvent) {
      if (closed) return
      const bytes = encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
      if (controller) {
        controller.enqueue(bytes)
      } else {
        buffered.push(bytes)
      }
    },
    close() {
      if (closed) return
      closed = true
      if (controller) {
        controller.close()
      }
    },
    error(err: unknown) {
      if (closed) return
      closed = true
      if (controller) {
        controller.error(err)
      }
    },
  }
}

export function sseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function makeSource(overrides: Partial<SourceDto> = {}): SourceDto {
  return {
    id: 'sysprog',
    kind: 'git',
    rootPath: '/repo/sysprog',
    roles: [
      { glob: 'exercises/**', role: 'work' },
      { glob: 'notes/**', role: 'progress' },
    ],
    ignore: [],
    lastIndexedAt: '2026-11-28T10:00:00.000Z',
    files: 42,
    chunks: 210,
    git: {
      branch: 'main',
      head: '40a0210',
      uncommitted: 1,
      changes: [{ path: 'ch6/load_buf.c', status: ' M' }],
    },
    file: null,
    book: null,
    manifest: null,
    watching: true,
    editable: true,
    remote: null,
    ...overrides,
  }
}

export function makeBuild(overrides: Partial<BuildDto> = {}): BuildDto {
  return {
    version: '0.1.0',
    commit: {
      hash: 'bd495410c2a1e7f3b6d8e9a0f1c2d3e4f5a6b7c8',
      date: '2026-12-14T13:38:02-08:00',
      dirty: false,
    },
    startedAt: '2026-12-14T21:40:00.000Z',
    ...overrides,
  }
}

export function makeProvider(overrides: Partial<ProviderDto> = {}): ProviderDto {
  return {
    id: 'claude-code',
    label: 'Claude Code',
    available: true,
    detail: 'claude 2.1.0',
    models: [
      {
        id: 'default',
        label: 'Default (Opus 5.5)',
        resolved: 'claude-opus-5-5',
        efforts: ['low', 'medium', 'high', 'max'],
        fastMode: true,
      },
      {
        id: 'claude-opus-5-5',
        label: 'Opus 5.5',
        note: 'Deep reasoning',
        efforts: ['low', 'medium', 'high', 'max'],
        fastMode: true,
      },
      {
        id: 'claude-sonnet-4-6',
        label: 'Sonnet 4.6',
        note: 'Fast everyday model',
        efforts: ['low', 'medium', 'high'],
        fastMode: false,
      },
    ],
    ...overrides,
  }
}

export function makeNotebook(overrides: Partial<NotebookDto> = {}): NotebookDto {
  return {
    id: 'default',
    name: 'My notebook',
    createdAt: '2026-11-20T09:00:00.000Z',
    sources: 1,
    chats: 0,
    artifacts: 0,
    updatedAt: '2026-11-28T09:05:00.000Z',
    defaultModel: null,
    coverUrl: null,
    ...overrides,
  }
}

export function makeThread(overrides: Partial<ThreadDto> = {}): ThreadDto {
  return {
    id: 't1',
    notebookId: 'default',
    title: 'Chapter 6 review',
    provider: 'claude-code',
    model: null,
    effort: null,
    fastMode: false,
    createdAt: '2026-11-28T09:00:00.000Z',
    updatedAt: '2026-11-28T09:05:00.000Z',
    running: false,
    ...overrides,
  }
}

export function makeMessage(overrides: Partial<MessageDto> = {}): MessageDto {
  return {
    id: 1,
    threadId: 't1',
    role: 'user',
    content: 'Explain buffered I/O',
    events: [],
    model: null,
    effort: null,
    fastMode: false,
    createdAt: '2026-11-28T09:00:00.000Z',
    ...overrides,
  }
}

export function makeQuizArtifact(
  overrides: Omit<Partial<ArtifactDto>, 'kind' | 'payload'> & { payload?: QuizPayload } = {},
): ArtifactDto {
  const payload: QuizPayload = overrides.payload ?? {
    questions: [
      {
        prompt: 'What does `fsync` flush?',
        choices: ['Only stdio buffers', 'Kernel page cache to storage', 'CPU L1 cache'],
        answer: 1,
        explanation: '`fsync` asks the kernel to flush dirty buffers for the descriptor to disk.',
        citations: ['sysprog:src/io.c#L1-3'],
      },
      {
        prompt: 'Which flag opens a file read-only?',
        choices: ['O_RDONLY', 'O_WRONLY', 'O_RDWR'],
        answer: 0,
        explanation: '`O_RDONLY` opens for reading only.',
        citations: ['sysprog:src/io.c#L4-6'],
      },
    ],
  }
  return {
    id: 'q1',
    kind: 'quiz',
    title: 'Buffered I/O quiz',
    scope: { refs: ['sysprog:src/io.c'] },
    itemCount: payload.questions.length,
    model: 'claude-opus-5-5',
    notebookId: 'default',
    threadId: 't1',
    createdAt: '2026-11-28T09:10:00.000Z',
    files: 1,
    staleFiles: 0,
    attemptCount: 0,
    lastScore: null,
    provenance: [
      {
        sourceId: 'sysprog',
        path: 'src/io.c',
        version: 'abc1234',
        currentVersion: 'abc1234',
        stale: false,
        missing: false,
      },
    ],
    attempts: [],
    ...overrides,
    payload,
  }
}

export function makeFlashcardsArtifact(
  overrides: Omit<Partial<ArtifactDto>, 'kind' | 'payload'> & { payload?: FlashcardsPayload } = {},
): ArtifactDto {
  const payload: FlashcardsPayload = overrides.payload ?? {
    cards: [
      {
        front: 'What does `EINTR` mean?',
        back: 'A blocking syscall was interrupted by a signal handler.',
        citations: ['sysprog:src/io.c#L1-3'],
      },
      {
        front: 'What is `O_CLOEXEC` for?',
        back: 'Closes the file descriptor automatically across `execve`.',
        citations: ['sysprog:src/io.c#L4-6'],
      },
    ],
  }
  return {
    id: 'd1',
    kind: 'flashcards',
    title: 'Syscalls deck',
    scope: { refs: ['sysprog:src/io.c'] },
    itemCount: payload.cards.length,
    model: 'claude-opus-5-5',
    notebookId: 'default',
    threadId: 't1',
    createdAt: '2026-11-28T09:15:00.000Z',
    files: 1,
    staleFiles: 0,
    attemptCount: 0,
    lastScore: null,
    provenance: [
      {
        sourceId: 'sysprog',
        path: 'src/io.c',
        version: 'abc1234',
        currentVersion: 'abc1234',
        stale: false,
        missing: false,
      },
    ],
    attempts: [],
    ...overrides,
    payload,
  }
}

export function makeFile(overrides: Partial<FileDto> = {}): FileDto {
  const text =
    overrides.text ??
    [
      '#include <unistd.h>',
      '#include <fcntl.h>',
      'int read_all(int fd) {',
      '  char buf[64];',
      '  return (int)read(fd, buf, sizeof(buf));',
      '}',
    ].join('\n')
  return {
    ref: 'sysprog:src/io.c',
    sourceId: 'sysprog',
    path: 'src/io.c',
    text,
    totalLines: text.split('\n').length,
    range: null,
    ...overrides,
  }
}

function toArtifactSummary(
  a: ArtifactDto,
  due?: { dueCount: number; nextDueAt: string | null },
): ArtifactSummaryDto {
  return {
    id: a.id,
    kind: a.kind,
    title: a.title,
    scope: a.scope,
    itemCount: a.itemCount,
    model: a.model,
    notebookId: a.notebookId,
    threadId: a.threadId,
    createdAt: a.createdAt,
    ...(a.updatedAt !== undefined ? { updatedAt: a.updatedAt } : {}),
    ...(a.revision !== undefined ? { revision: a.revision } : {}),
    files: a.files,
    staleFiles: a.staleFiles,
    attemptCount: a.attemptCount,
    lastScore: a.lastScore,
    ...(a.kind === 'flashcards'
      ? {
          dueCount: due?.dueCount ?? a.dueCount ?? a.payload.cards.length,
          nextDueAt: due?.nextDueAt ?? a.nextDueAt ?? null,
        }
      : {}),
  }
}

function parseFileRef(ref: string): {
  baseRef: string
  range: { start: number; end: number } | null
} {
  const hashIdx = ref.indexOf('#')
  if (hashIdx < 0) return { baseRef: ref, range: null }
  const baseRef = ref.slice(0, hashIdx)
  const frag = ref.slice(hashIdx + 1)
  const m = /^L(\d+)(?:-(\d+))?$/.exec(frag)
  if (!m) return { baseRef, range: null }
  const start = Number(m[1])
  const end = m[2] ? Number(m[2]) : start
  return { baseRef, range: { start, end } }
}

export function makeIngestJob(overrides: Partial<IngestJobDto> = {}): IngestJobDto {
  return {
    id: 'kafka-1234abcd',
    file: 'the-metamorphosis.pdf',
    pageCount: 88,
    outline: true,
    status: 'ready',
    chapters: [{ number: '01', title: 'CUERPO IN', first: 4, last: 87 }],
    extracted: null,
    agent: null,
    progress: null,
    summary: null,
    agentSummary: null,
    error: null,
    target: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  }
}

export function makeStudyLogEntry(overrides: Partial<StudyLogEntryDto> = {}): StudyLogEntryDto {
  return {
    id: 'a1b2c3d4',
    kind: 'misconception',
    title: 'Thinks read() always fills the buffer',
    body: 'Short reads are normal on pipes.',
    status: 'open',
    sourceId: 'sysprog',
    chapter: 'ch05',
    exercise: null,
    refs: ['sysprog:src/io.c#L3-5'],
    resolvedAt: null,
    threadId: null,
    history: [{ at: '2026-12-01T10:00:00.000Z', status: 'open' }],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  }
}

export type FakeApiOptions = {
  notebooks?: NotebookDto[]
  overview?: NotebookOverviewDto
  home?: NotebookHomeDto
  globalDefault?: ModelChoice | null
  sources?: SourceDto[]
  providers?: ProviderDto[]
  threads?: ThreadDto[]
  messagesByThread?: Record<string, MessageDto[]>
  artifacts?: ArtifactDto[]
  flashcardSchedules?: FlashcardScheduleDto[]
  /** Spaced-review ratings of learned cards from before the test, per deck. */
  deckRetention?: Record<string, { reviews: number; remembered: number }>
  files?: Record<string, FileDto>
  notebookFiles?: NotebookFileDto[]
  books?: Record<string, BookDto>
  bookPdfs?: Record<string, Uint8Array>
  asides?: Record<string, AsideDto[]>
  annotations?: AnnotationDto[]
  studyLog?: StudyLogEntryDto[]
  sourceEdits?: (SourceEditDetailDto & { threadId: string })[]
  progress?: Record<string, ReadingProgressDto[]>
  recalls?: Record<string, SectionRecallDto[]>
  warmups?: Record<string, SectionWarmupDto[]>
  terms?: Record<string, BookTermDto[]>
  passageCards?: Record<string, PassageCardDto[]>
  dueRecalls?: DueRecallsResponse
  dueTerms?: DueTermsResponse
  activity?: StudyActivityDto
  /** Day detail by date; any other day is empty. */
  activityDays?: Record<string, ActivityDayDetailDto>
  plans?: ReadingPlanDto[]
  flags?: Record<string, BookFlagDto[]>
  blockAnswers?: Record<string, BlockAnswerDto>
  directories?: Record<string, ListDto>
  searchHits?: SearchHitDto[]
  explorers?: ExplorerDto[]
  podcasts?: PodcastDto[]
  podcastCapability?: PodcastCapabilityDto
  build?: BuildDto
  ingestJobs?: IngestJobDto[]
  onPostTurn?: (
    threadId: string,
    body: TurnRequest,
    signal?: AbortSignal,
  ) => Response | Promise<Response>
  onAttachTurn?: (threadId: string, signal?: AbortSignal) => Response | Promise<Response>
  onCancelTurn?: (threadId: string) => { cancelled: boolean } | Promise<{ cancelled: boolean }>
  /** Runs before `POST /api/threads` creates the chat, so a test can hold the create. */
  onCreateThread?: () => void | Promise<void>
}

export type FakeApi = {
  notebooks: NotebookDto[]
  overview: NotebookOverviewDto
  home: NotebookHomeDto
  globalDefault: ModelChoice | null
  backgroundModel: ModelChoice | null
  showThinking: boolean
  sources: SourceDto[]
  providers: ProviderDto[]
  threads: ThreadDto[]
  messagesByThread: Map<string, MessageDto[]>
  artifacts: ArtifactDto[]
  files: Map<string, FileDto>
  directories: Map<string, ListDto>
  searchHits: SearchHitDto[]
  explorers: Map<string, ExplorerDto>
  podcasts: Map<string, PodcastDto>
  podcastCapability: PodcastCapabilityDto
  build: BuildDto
  ingestJobs: IngestJobDto[]
  annotations: AnnotationDto[]
  studyLog: StudyLogEntryDto[]
  sourceEdits: (SourceEditDetailDto & { threadId: string })[]
  progress: Map<string, ReadingProgressDto[]>
  calls: RecordedCall[]
  onPostTurn?: FakeApiOptions['onPostTurn']
  onAttachTurn?: FakeApiOptions['onAttachTurn']
  onCancelTurn?: FakeApiOptions['onCancelTurn']
  onCreateThread?: FakeApiOptions['onCreateThread']
  install: () => () => void
  restore: () => void
}

export function createFakeApi(options: FakeApiOptions = {}): FakeApi {
  const notebooks = [...(options.notebooks ?? [makeNotebook()])]
  const sources = [...(options.sources ?? [makeSource()])]
  const providers = [...(options.providers ?? [makeProvider()])]
  const threads = [...(options.threads ?? [])]
  const messagesByThread = new Map<string, MessageDto[]>(
    Object.entries(options.messagesByThread ?? {}).map(([id, msgs]) => [id, [...msgs]]),
  )
  const artifacts = [...(options.artifacts ?? [])]
  const flashcardSchedules = new Map<string, FlashcardScheduleDto>(
    (options.flashcardSchedules ?? []).map((s) => [`${s.artifactId}:${s.cardIndex}`, s]),
  )
  const missedDecks = new Map<string, { deckId: string; questions: number[] }>()
  const missedCardsOf = (quizId: string): MissedCardsDto => {
    const link = missedDecks.get(quizId)
    const deck = link && artifacts.find((a) => a.id === link.deckId)
    if (!link || deck?.kind !== 'flashcards') return { deck: null, questions: [] }
    return {
      deck: { id: deck.id, title: deck.title, cardCount: deck.payload.cards.length },
      questions: [...link.questions].sort((a, b) => a - b),
    }
  }
  const flashcardReviews: {
    id: string
    key: string
    rating: ReviewFlashcardRequest['rating']
    prior: FlashcardScheduleDto | undefined
  }[] = []

  const RATING_INTERVALS: Record<FsrsRating, number> = {
    again: 60_000,
    hard: 330_000,
    good: 600_000,
    easy: 8 * 86_400_000,
  }

  function makeFakePreviews(nowMs: number): FlashcardRatingPreviewsDto {
    return {
      again: {
        dueAt: new Date(nowMs + RATING_INTERVALS.again).toISOString(),
        intervalMs: RATING_INTERVALS.again,
      },
      hard: {
        dueAt: new Date(nowMs + RATING_INTERVALS.hard).toISOString(),
        intervalMs: RATING_INTERVALS.hard,
      },
      good: {
        dueAt: new Date(nowMs + RATING_INTERVALS.good).toISOString(),
        intervalMs: RATING_INTERVALS.good,
      },
      easy: {
        dueAt: new Date(nowMs + RATING_INTERVALS.easy).toISOString(),
        intervalMs: RATING_INTERVALS.easy,
      },
    }
  }

  function getSchedule(artifactId: string, cardIndex: number, nowMs: number): FlashcardScheduleDto {
    const key = `${artifactId}:${cardIndex}`
    const existing = flashcardSchedules.get(key)
    if (existing) {
      return {
        ...existing,
        isDue: existing.state === 'new' || Date.parse(existing.dueAt) <= nowMs,
      }
    }
    return {
      artifactId,
      cardIndex,
      state: 'new',
      dueAt: new Date(nowMs).toISOString(),
      stability: 0,
      difficulty: 0,
      scheduledDays: 0,
      learningSteps: 0,
      reps: 0,
      lapses: 0,
      lastReviewAt: null,
      isDue: true,
    }
  }

  function buildFakeDeckProgress(artifactId: string, cardCount: number): DeckProgressDto {
    const nowMs = Date.now()
    const stages = { new: 0, learning: 0, young: 0, mature: 0 }
    const dueAt: string[] = []
    for (let i = 0; i < cardCount; i++) {
      const schedule = getSchedule(artifactId, i, nowMs)
      if (schedule.state === 'new') {
        stages.new += 1
        continue
      }
      if (schedule.state === 'review') {
        if (schedule.scheduledDays >= 21) stages.mature += 1
        else stages.young += 1
      } else stages.learning += 1
      if (Date.parse(schedule.dueAt) <= nowMs + 7 * 86_400_000) dueAt.push(schedule.dueAt)
    }
    const seeded = options.deckRetention?.[artifactId] ?? { reviews: 0, remembered: 0 }
    const logged = flashcardReviews.filter(
      (r) => r.key.startsWith(`${artifactId}:`) && r.prior?.state === 'review',
    )
    return {
      stages,
      retention: {
        days: 30,
        reviews: seeded.reviews + logged.length,
        remembered: seeded.remembered + logged.filter((r) => r.rating !== 'again').length,
      },
      upcoming: { days: 7, dueAt: dueAt.sort() },
    }
  }

  function buildFakeDueQueue(filterArtifactId?: string): DueQueueDto {
    const nowMs = Date.now()
    const decks = artifacts.filter(
      (a): a is Extract<ArtifactDto, { kind: 'flashcards' }> =>
        a.kind === 'flashcards' && (!filterArtifactId || a.id === filterArtifactId),
    )
    const items: DueFlashcardDto[] = []
    let totalCards = 0
    let newCount = 0
    let learningCount = 0
    let reviewCount = 0
    let earliestFutureMs: number | null = null

    for (const deck of decks) {
      deck.payload.cards.forEach((card, cardIndex) => {
        totalCards += 1
        const schedule = getSchedule(deck.id, cardIndex, nowMs)
        if (!schedule.isDue) {
          const dueMs = Date.parse(schedule.dueAt)
          if (earliestFutureMs === null || dueMs < earliestFutureMs) earliestFutureMs = dueMs
          return
        }
        if (schedule.state === 'new') newCount += 1
        else if (schedule.state === 'learning' || schedule.state === 'relearning')
          learningCount += 1
        else reviewCount += 1
        items.push({
          artifactId: deck.id,
          deckTitle: deck.title,
          cardIndex,
          card,
          schedule,
          previews: makeFakePreviews(nowMs),
        })
      })
    }

    return {
      dueCount: items.length,
      newCount,
      learningCount,
      reviewCount,
      totalCards,
      nextDueAt: earliestFutureMs !== null ? new Date(earliestFutureMs).toISOString() : null,
      items,
    }
  }
  const files = new Map<string, FileDto>(Object.entries(options.files ?? {}))
  const books = new Map<string, BookDto>(Object.entries(options.books ?? {}))
  const bookPdfs = new Map<string, Uint8Array>(Object.entries(options.bookPdfs ?? {}))
  const asides = new Map<string, AsideDto[]>(Object.entries(options.asides ?? {}))
  const terms = new Map<string, BookTermDto[]>(Object.entries(options.terms ?? {}))
  const flags = new Map<string, BookFlagDto[]>(
    Object.entries(options.flags ?? {}).map(([id, list]) => [id, list.map((f) => ({ ...f }))]),
  )
  // Saved block fixes by book, and the file text each replaced, to undo it.
  const fixes = new Map<string, (BookFixDto & { ref: string; before: string })[]>()
  const directories = new Map<string, ListDto>(Object.entries(options.directories ?? {}))
  const searchHits = [...(options.searchHits ?? [])]
  const explorers = new Map<string, ExplorerDto>((options.explorers ?? []).map((e) => [e.id, e]))
  const podcasts = new Map<string, PodcastDto>((options.podcasts ?? []).map((p) => [p.id, p]))
  const podcastCapability: PodcastCapabilityDto = options.podcastCapability ?? {
    available: true,
    reason: null,
  }
  const ingestJobs = (options.ingestJobs ?? []).map((j) => ({ ...j }))
  const annotations = (options.annotations ?? []).map((a) => ({ ...a }))
  const studyLog = (options.studyLog ?? []).map((e) => ({ ...e }))
  const sourceEdits = (options.sourceEdits ?? []).map((e) => ({ ...e }))
  let nextStudyLogSeq = 1
  const progress = new Map<string, ReadingProgressDto[]>(Object.entries(options.progress ?? {}))
  const plans = new Map<string, ReadingPlanDto>((options.plans ?? []).map((p) => [p.bookId, p]))
  const calls: RecordedCall[] = []
  let nextAnnotationSeq = annotations.length + 1

  let nextThreadSeq = threads.length + 1
  let nextAttemptSeq = 1
  let originalFetch: typeof globalThis.fetch | null = null

  const api: FakeApi = {
    notebooks,
    overview: options.overview ?? {
      text: null,
      writing: false,
      stale: false,
      available: false,
      createdAt: null,
    },
    home: options.home ?? { rows: [], suggestions: [] },
    globalDefault: options.globalDefault ?? null,
    backgroundModel: null,
    showThinking: true,
    sources,
    providers,
    threads,
    messagesByThread,
    artifacts,
    files,
    directories,
    searchHits,
    explorers,
    podcasts,
    podcastCapability,
    build: options.build ?? makeBuild(),
    ingestJobs,
    annotations,
    studyLog,
    sourceEdits,
    progress,
    calls,
    onPostTurn: options.onPostTurn,
    onAttachTurn: options.onAttachTurn,
    onCancelTurn: options.onCancelTurn,
    onCreateThread: options.onCreateThread,
    install() {
      if (originalFetch !== null) return api.restore
      originalFetch = globalThis.fetch.bind(globalThis)
      globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        const url = new URL(rawUrl, window.location.origin)
        if (!url.pathname.startsWith('/api/')) {
          if (!originalFetch) throw new Error('originalFetch missing')
          return originalFetch(input, init)
        }

        const method = (
          init?.method ?? (input instanceof Request ? input.method : 'GET')
        ).toUpperCase()
        let parsedBody: unknown
        if (typeof init?.body === 'string' && init.body.length > 0) {
          try {
            parsedBody = JSON.parse(init.body)
          } catch {
            parsedBody = init.body
          }
        }
        if (matchApiRoute(method, url.pathname) === null) {
          routeProblems.push(`${method} ${url.pathname}: the server has no such route`)
        }
        calls.push({
          method,
          url: rawUrl,
          pathname: url.pathname,
          search: url.search,
          body: parsedBody,
        })

        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        )
        return handleApiRequest(api, method, url, parsedBody, init?.signal ?? undefined, headers)
      }
      return api.restore
    },
    restore() {
      if (originalFetch !== null) {
        globalThis.fetch = originalFetch
        originalFetch = null
      }
    },
  }

  async function handleApiRequest(
    state: FakeApi,
    method: string,
    url: URL,
    body: unknown,
    signal?: AbortSignal,
    headers?: Headers,
  ): Promise<Response> {
    const { searchParams } = url
    let pathname = url.pathname

    const ingest = /^\/api\/ingest(?:\/([^/]+))?(?:\/([a-z]+))?$/.exec(pathname)
    if (ingest) {
      const id = decodeURIComponent(ingest[1] ?? '')
      const what = ingest[2]
      if (!id && method === 'GET') return jsonResponse([...state.ingestJobs])
      const index = state.ingestJobs.findIndex((j) => j.id === id)
      const job = state.ingestJobs[index]
      if (!job) return jsonResponse({ error: `Unknown job: ${id}` }, 404)
      if (!what && method === 'GET') return jsonResponse({ ...job })
      if (!what && method === 'DELETE') {
        state.ingestJobs.splice(index, 1)
        return jsonResponse({ ok: true })
      }
      if (what === 'extract' && method === 'POST') {
        const req = body as IngestExtractRequest
        const total = req.chapters.reduce((n, c) => n + c.last - c.first + 1, 0)
        Object.assign(job, {
          status: 'extracting',
          chapters: req.chapters,
          agent: req.agent,
          error: null,
          progress: { phase: 'pages', done: 0, total },
        })
        return jsonResponse({ ...job }, 202)
      }
      if (what === 'cancel' && method === 'POST') {
        Object.assign(job, { status: 'failed', error: 'Cancelled', progress: null })
        return jsonResponse({ ...job })
      }
      if (what === 'add' && method === 'POST') {
        const req = body as IngestAddRequest
        let notebookId = req.notebookId ?? 'default'
        if (req.notebookName) {
          notebookId = req.notebookName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
          state.notebooks.unshift(makeNotebook({ id: notebookId, name: req.notebookName }))
        }
        state.ingestJobs.splice(index, 1)
        const result: IngestAddResult = job.target
          ? {
              notebookId: job.target.notebookId ?? 'default',
              bookId: job.target.book,
              chapters: [`ch${job.target.chapter}`],
              flags: 0,
            }
          : {
              notebookId,
              bookId: req.bookId,
              chapters: (job.extracted ?? []).map((c) => `ch${c.number}`),
              flags: job.summary?.flags ?? 0,
            }
        return jsonResponse(result, 201)
      }
    }

    if (pathname === '/api/notebooks' && method === 'GET') {
      return jsonResponse([...state.notebooks])
    }
    if (pathname === '/api/notebooks' && method === 'POST') {
      const req = (body ?? {}) as CreateNotebookRequest
      const base = req.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
      let id = base || 'notebook'
      for (let n = 2; state.notebooks.some((nb) => nb.id === id); n += 1) id = `${base}-${n}`
      const now = new Date().toISOString()
      const created = makeNotebook({
        id,
        name: req.name.trim(),
        createdAt: now,
        updatedAt: now,
        sources: 0,
      })
      state.notebooks.unshift(created)
      return jsonResponse(created, 201)
    }
    const notebookMatch = /^\/api\/notebooks\/([^/]+)(\/.*)?$/.exec(pathname)
    let nestedNotebook: string | null = null
    if (notebookMatch) {
      const id = decodeURIComponent(notebookMatch[1] ?? '')
      const index = state.notebooks.findIndex((nb) => nb.id === id)
      if (index < 0) return jsonResponse({ error: `Notebook not found: ${id}` }, 404)
      const rest = notebookMatch[2]
      if (rest === undefined) {
        if (method === 'PATCH') {
          const req = (body ?? {}) as UpdateNotebookRequest
          const current = state.notebooks[index] ?? makeNotebook()
          const updated = {
            ...current,
            name: req.name?.trim() ?? current.name,
            defaultModel: req.defaultModel === undefined ? current.defaultModel : req.defaultModel,
          }
          state.notebooks[index] = updated
          return jsonResponse(updated)
        }
        if (method === 'DELETE') {
          state.notebooks.splice(index, 1)
          return jsonResponse({ ok: true })
        }
      } else {
        // Nested routes serve the one set of fake data, whichever notebook asks.
        nestedNotebook = id
        pathname = `/api${rest}`
      }
    }

    if (method === 'POST' && /^\/api\/books\/[^/]+\/asides$/.test(pathname)) {
      const bookId = decodeURIComponent(pathname.split('/')[3] ?? '')
      const req = body as CreateAsideRequest
      const file = req.at.includes(':')
        ? (req.at.split(':')[1] ?? '').split('#')[0]
        : [...state.files.values()].find(
            (f) => f.sourceId === bookId && f.text.includes(`<!-- b:${req.at.slice(1)} -->`),
          )?.path
      // A line ref pins to the last block whose marker comes before its line.
      const line = Number(/#L(\d+)/.exec(req.at)?.[1] ?? 0)
      const lines = state.files.get(`${bookId}:${file}`)?.text.split('\n') ?? []
      const markerAbove = lines
        .slice(0, line)
        .flatMap((l) => /^<!-- b:([0-9a-f]+) -->$/.exec(l)?.slice(1) ?? [])
        .at(-1)
      const block =
        /(b[0-9a-f]{6,})$/.exec(req.at)?.[1] ?? (markerAbove ? `b${markerAbove}` : undefined)
      if (!block || !file) return jsonResponse({ error: `${bookId} has no block ${req.at}` }, 400)
      const explorer = req.explorerId ? state.explorers.get(req.explorerId) : undefined
      const id = `pin${asides.get(bookId)?.length ?? 0}`
      const aside: AsideDto = {
        id,
        bookId,
        block,
        file: file ?? '',
        scope: 'paragraph',
        kind: req.kind ?? 'explain',
        title: req.title,
        body: req.body,
        cites: [`${bookId}:${file}#${block}`],
        outside: [],
        explorer: explorer
          ? {
              id: explorer.id,
              title: explorer.title,
              caption: explorer.caption,
              kitVersion: explorer.kitVersion,
            }
          : null,
        sourceThreadId: req.sourceThreadId ?? null,
        createdAt: new Date().toISOString(),
        createdBy: 'corvus',
        stale: false,
        missing: false,
      }
      asides.set(bookId, [...(asides.get(bookId) ?? []), aside])
      const created: CreateAsideResponse = { id, bookId, block, file: file ?? '' }
      return jsonResponse(created, 201)
    }

    const asideMatch = /^\/api\/asides\/([^/]+)$/.exec(pathname)
    if (asideMatch && method === 'DELETE') {
      const id = decodeURIComponent(asideMatch[1] ?? '')
      for (const [bookId, list] of asides) {
        asides.set(
          bookId,
          list.filter((a) => a.id !== id),
        )
      }
      return jsonResponse({ ok: true })
    }

    if (method === 'GET' && pathname === '/api/explorers') {
      const pinned = [...asides.values()].flat()
      const list: ExplorerSummaryDto[] = [...state.explorers.values()]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map((e) => ({
          id: e.id,
          threadId: e.threadId,
          title: e.title,
          caption: e.caption,
          cites: e.cites,
          createdAt: e.createdAt,
          pins: pinned
            .filter((a) => a.explorer?.id === e.id)
            .map((a) => ({ asideId: a.id, bookId: a.bookId, block: a.block, file: a.file })),
        }))
      return jsonResponse(list)
    }

    if (method === 'POST' && pathname.startsWith('/api/books/')) {
      const [bookId = '', what, id = ''] = decodeURIComponent(
        pathname.slice('/api/books/'.length),
      ).split('/')
      if (what === 'chapters' && pathname.endsWith('/reextract')) {
        const number = id.replace(/^ch/, '')
        const job = makeIngestJob({
          id: `${bookId}-again`,
          chapters: [{ number, title: `Chapter ${number}`, first: 1, last: 10 }],
          target: { book: bookId, chapter: number, notebookId: nestedNotebook },
        })
        state.ingestJobs.unshift(job)
        return jsonResponse(job, 201)
      }
      const list = flags.get(bookId) ?? []
      if (what === 'flags') {
        const flag = list.find((f) => f.id === id)
        const status =
          typeof body === 'object' && body !== null && 'status' in body ? body.status : null
        if (!flag || (status !== 'open' && status !== 'accepted')) {
          return jsonResponse({ error: 'No flag' }, 404)
        }
        flag.status = status
        return jsonResponse({ id: flag.id, status })
      }
      if (what === 'blocks' && pathname.endsWith('/ask')) {
        const answer = options.blockAnswers?.[id]
        return answer ? jsonResponse(answer) : jsonResponse({ error: 'No answer' }, 400)
      }
      if (what === 'fixes' && pathname.endsWith('/undo')) {
        const own = fixes.get(bookId) ?? []
        const fix = own.find((f) => f.id === id)
        const file = fix ? state.files.get(fix.ref) : undefined
        if (!fix || !file) return jsonResponse({ error: `No fix ${id}` }, 400)
        state.files.set(fix.ref, { ...file, text: fix.before })
        fixes.set(
          bookId,
          own.filter((f) => f !== fix),
        )
        for (const f of list) if (f.block === fix.block && f.status === 'fixed') f.status = 'open'
        return jsonResponse({ blockIds: [fix.block] })
      }
      if (what === 'blocks' && pathname.endsWith('/fix')) {
        const text =
          typeof body === 'object' && body !== null && 'text' in body ? String(body.text) : ''
        for (const [ref, file] of state.files) {
          if (!ref.startsWith(`${bookId}:`)) continue
          const marker = `<!-- b:${id.slice(1)} -->\n`
          const at = file.text.indexOf(marker)
          if (at < 0) continue
          const start = at + marker.length
          const end = file.text.indexOf('\n\n', start)
          const next =
            file.text.slice(0, start) + text + file.text.slice(end < 0 ? file.text.length : end)
          state.files.set(ref, { ...file, text: next })
          const path = ref.slice(bookId.length + 1)
          fixes.set(bookId, [
            ...(fixes.get(bookId) ?? []),
            {
              id: `o${id}`,
              chapter: path.split('/')[0] ?? '',
              block: id,
              file: path,
              createdAt: new Date(0).toISOString(),
              ref,
              before: file.text,
            },
          ])
        }
        for (const f of list) if (f.block === id && f.status === 'open') f.status = 'fixed'
        return jsonResponse({ blockIds: [id] })
      }
    }

    const threadEditsMatch = /^\/api\/threads\/([^/]+)\/source-edits$/.exec(pathname)
    if (threadEditsMatch && method === 'GET') {
      return jsonResponse(
        state.sourceEdits
          .filter((e) => e.threadId === threadEditsMatch[1])
          .map(({ threadId: _t, before: _b, after: _a, ...dto }) => dto),
      )
    }
    const editMatch = /^\/api\/source-edits\/([^/]+)(\/undo)?$/.exec(pathname)
    if (editMatch) {
      const edit = state.sourceEdits.find((e) => e.id === editMatch[1])
      if (!edit) return jsonResponse({ error: 'Unknown edit' }, 404)
      if (editMatch[2] && method === 'POST') {
        if (edit.undoneAt) return jsonResponse({ error: 'This edit is already undone.' }, 409)
        edit.undoneAt = new Date().toISOString()
        const { threadId: _t, before: _b, after: _a, ...dto } = edit
        return jsonResponse(dto)
      }
      const { threadId: _t, ...detail } = edit
      return jsonResponse(detail)
    }
    const patchSourceMatch = /^\/api\/sources\/([^/]+)$/.exec(pathname)
    if (patchSourceMatch && method === 'PATCH') {
      const source = state.sources.find((s) => s.id === patchSourceMatch[1])
      if (!source) return jsonResponse({ error: 'Unknown source' }, 404)
      source.editable = (body as UpdateSourceRequest).editable
      return jsonResponse(source)
    }
    if (pathname === '/api/study-log' && method === 'GET') {
      return jsonResponse(
        [...state.studyLog].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      )
    }
    if (pathname === '/api/study-log' && method === 'POST') {
      const req = body as CreateStudyLogRequest
      const at = new Date(Date.UTC(2026, 11, 2, 0, nextStudyLogSeq)).toISOString()
      const created = makeStudyLogEntry({
        id: `f${String(nextStudyLogSeq++).padStart(7, '0')}`,
        kind: req.kind,
        title: req.title,
        body: req.body ?? '',
        status: req.status ?? (req.kind === 'misconception' ? 'open' : null),
        sourceId: null,
        chapter: req.chapter ?? null,
        exercise: req.exercise ?? null,
        refs: req.refs ?? [],
        history: [{ at, status: req.status ?? null }],
        createdAt: at,
        updatedAt: at,
      })
      state.studyLog.push(created)
      return jsonResponse(created, 201)
    }
    const studyLogMatch = /^\/api\/study-log\/([^/]+)(\/undo)?$/.exec(pathname)
    if (studyLogMatch) {
      const index = state.studyLog.findIndex((e) => e.id === studyLogMatch[1])
      const found = state.studyLog[index]
      if (!found) return jsonResponse({ error: 'Study log entry not found' }, 404)
      if (studyLogMatch[2] && method === 'POST') {
        const prev = found.history.at(-1)?.prev
        if (!prev) {
          state.studyLog.splice(index, 1)
          return jsonResponse({ entry: null })
        }
        const reverted = { ...found, ...prev, history: found.history.slice(0, -1) }
        state.studyLog[index] = reverted
        return jsonResponse({ entry: reverted })
      }
      if (method === 'DELETE') {
        state.studyLog.splice(index, 1)
        return jsonResponse({ ok: true })
      }
      if (method === 'PATCH') {
        const { note, ...patch } = body as UpdateStudyLogRequest
        const prev = {
          title: found.title,
          body: found.body,
          status: found.status,
          sourceId: found.sourceId,
          chapter: found.chapter,
          exercise: found.exercise,
          refs: found.refs,
          resolvedAt: found.resolvedAt,
        }
        const at = new Date(Date.parse(found.updatedAt) + 60_000).toISOString()
        const next = { ...prev }
        for (const [key, value] of Object.entries(patch)) {
          if (value !== undefined && key in next) Object.assign(next, { [key]: value })
        }
        const updated: StudyLogEntryDto = {
          ...found,
          ...next,
          history: [...found.history, { at, status: next.status, note, prev }],
          updatedAt: at,
        }
        state.studyLog[index] = updated
        return jsonResponse(updated)
      }
    }

    if (pathname === '/api/annotations/tags' && method === 'GET') {
      const counts = new Map<string, number>()
      for (const a of state.annotations)
        for (const t of a.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
      return jsonResponse(
        [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count),
      )
    }
    if (pathname === '/api/annotations' && method === 'GET') {
      const source = searchParams.get('source')
      const chapter = searchParams.get('chapter')
      const tag = searchParams.get('tag')
      return jsonResponse(
        state.annotations.filter(
          (a) =>
            (!source || a.sourceId === source) &&
            (!chapter || a.path.startsWith(`${chapter}/`)) &&
            (!tag || a.tags.includes(tag)),
        ),
      )
    }
    if (pathname === '/api/annotations' && method === 'POST') {
      const req = body as CreateAnnotationRequest
      const file = [...state.files.values()].find(
        (f) => f.sourceId === req.sourceId && f.text.includes(`<!-- b:${req.block.slice(1)} -->`),
      )
      if (!file) return jsonResponse({ error: `No block ${req.block}` }, 400)
      const at = new Date(Date.UTC(2026, 11, 1, 0, nextAnnotationSeq)).toISOString()
      const created: AnnotationDto = {
        id: `ann${nextAnnotationSeq++}`,
        sourceId: req.sourceId,
        path: file.path,
        block: req.block,
        quote: req.quote ?? null,
        tags: req.tags ?? [],
        note: req.note ?? '',
        createdAt: at,
        updatedAt: at,
        stale: false,
      }
      state.annotations.push(created)
      return jsonResponse(created, 201)
    }
    const annotationMatch = /^\/api\/annotations\/([^/]+)$/.exec(pathname)
    if (annotationMatch) {
      const index = state.annotations.findIndex((a) => a.id === annotationMatch[1])
      const found = state.annotations[index]
      if (!found) return jsonResponse({ error: 'Unknown annotation' }, 404)
      if (method === 'DELETE') {
        state.annotations.splice(index, 1)
        return jsonResponse({ ok: true })
      }
      if (method === 'PATCH') {
        const patch = body as UpdateAnnotationRequest
        const updated = { ...found, ...patch }
        state.annotations[index] = updated
        return jsonResponse(updated)
      }
    }

    if (pathname === '/api/recalls/due' && method === 'GET') {
      return jsonResponse(options.dueRecalls ?? { items: [], nextDueAt: null })
    }

    if (pathname === '/api/activity' && method === 'GET') {
      return jsonResponse(
        options.activity ?? {
          days: [],
          streak: 0,
          lastStudied: null,
          summary: { days: 0, reviews: 0, remembered: 0, quizQuestions: 0, quizRight: 0 },
        },
      )
    }

    const activityDayMatch = /^\/api\/activity\/(\d{4}-\d{2}-\d{2})$/.exec(pathname)
    if (activityDayMatch?.[1] && method === 'GET') {
      const date = activityDayMatch[1]
      return jsonResponse(
        options.activityDays?.[date] ?? { date, decks: [], quizzes: [], recalls: [], sections: [] },
      )
    }

    if (pathname === '/api/terms/due' && method === 'GET') {
      return jsonResponse(options.dueTerms ?? { items: [], nextDueAt: null })
    }

    if (pathname === '/api/plans' && method === 'GET') {
      return jsonResponse([...plans.values()])
    }

    const planMatch = /^\/api\/books\/([^/]+)\/plan$/.exec(pathname)
    if (planMatch && (method === 'PUT' || method === 'DELETE')) {
      const bookId = decodeURIComponent(planMatch[1] ?? '')
      if (method === 'DELETE') {
        plans.delete(bookId)
        return jsonResponse({ ok: true })
      }
      const finishBy =
        typeof body === 'object' && body !== null && 'finishBy' in body ? String(body.finishBy) : ''
      const book = options.books?.[bookId]
      const sections =
        book?.chapters.flatMap((c) =>
          c.sections.map((sec) => ({
            chapter: c.id,
            chapterTitle: c.title,
            file: sec.file,
            title: sec.title,
          })),
        ) ?? []
      plans.set(bookId, {
        bookId,
        bookTitle: book?.title ?? bookId,
        totalSections: sections.length,
        sectionsLeft: sections.length,
        daysLeft: 1,
        todayTarget: sections.length,
        openedToday: 0,
        everyDays: 1,
        nextReadingDay: null,
        next: sections.slice(0, 5),
        ...plans.get(bookId),
        finishBy,
      })
      return jsonResponse({ bookId, finishBy })
    }

    const recallsMatch = /^\/api\/books\/([^/]+)\/recalls$/.exec(pathname)
    if (recallsMatch && method === 'GET') {
      return jsonResponse(options.recalls?.[decodeURIComponent(recallsMatch[1] ?? '')] ?? [])
    }

    const passageCardsMatch = /^\/api\/books\/([^/]+)\/cards$/.exec(pathname)
    if (passageCardsMatch && method === 'GET') {
      return jsonResponse(
        options.passageCards?.[decodeURIComponent(passageCardsMatch[1] ?? '')] ?? [],
      )
    }
    const studyNotesMatch = /^\/api\/books\/([^/]+)\/study-notes$/.exec(pathname)
    if (studyNotesMatch && method === 'GET') {
      const bookId = decodeURIComponent(studyNotesMatch[1] ?? '')
      const tag = searchParams.get('tag')
      const notes = state.annotations.filter(
        (a) => a.sourceId === bookId && (!tag || a.tags.includes(tag)),
      )
      const lines = [`# ${options.books?.[bookId]?.title ?? bookId}`]
      for (const a of notes) lines.push(`> ${a.quote ?? a.block}`, a.note)
      return new Response(`${lines.join('\n\n')}\n`, {
        headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
      })
    }
    const termsMatch = /^\/api\/books\/([^/]+)\/terms(?:\/([^/]+))?$/.exec(pathname)
    if (termsMatch) {
      const bookId = decodeURIComponent(termsMatch[1] ?? '')
      const termId = termsMatch[2] ? decodeURIComponent(termsMatch[2]) : null
      const list = terms.get(bookId) ?? []
      if (!termId && method === 'GET') return jsonResponse(list)
      if (termId && method === 'DELETE') {
        if (!list.some((t) => t.id === termId)) {
          return jsonResponse({ error: `Key term not found: ${termId}` }, 404)
        }
        terms.set(
          bookId,
          list.filter((t) => t.id !== termId),
        )
        return jsonResponse({ ok: true })
      }
    }
    const warmupsMatch = /^\/api\/books\/([^/]+)\/warmups$/.exec(pathname)
    if (warmupsMatch && method === 'GET') {
      return jsonResponse(options.warmups?.[decodeURIComponent(warmupsMatch[1] ?? '')] ?? [])
    }

    const progressMatch = /^\/api\/books\/([^/]+)\/progress(?:\/([^/]+))?$/.exec(pathname)
    if (progressMatch) {
      const bookId = decodeURIComponent(progressMatch[1] ?? '')
      const list = state.progress.get(bookId) ?? []
      if (method === 'GET') return jsonResponse(list)
      const chapter = decodeURIComponent(progressMatch[2] ?? '')
      if (method === 'PUT' && chapter) {
        const req = body as SaveProgressRequest
        const current = list.find((p) => p.chapter === chapter)
        const scroll = { ...(current?.scroll ?? {}) }
        if (req.scrollY !== undefined) scroll[req.file] = Math.round(req.scrollY)
        const saved: ReadingProgressDto = {
          chapter,
          lastFile: req.file,
          block: req.block === undefined ? (current?.block ?? null) : req.block,
          opened: [...new Set([...(current?.opened ?? []), req.file])],
          scroll,
          updatedAt: new Date().toISOString(),
        }
        state.progress.set(bookId, [saved, ...list.filter((p) => p.chapter !== chapter)])
        return jsonResponse(saved)
      }
    }

    if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/api/books/')) {
      const rest = decodeURIComponent(pathname.slice('/api/books/'.length))
      if (rest.endsWith('/pdf')) {
        const bookId = rest.slice(0, -'/pdf'.length)
        const bytes = bookPdfs.get(bookId)
        if (!bytes) return jsonResponse({ error: `No PDF for ${bookId}` }, 404)
        const baseHeaders = {
          'Content-Type': 'application/pdf',
          'Accept-Ranges': 'bytes',
        }
        const range = headers?.get('range')
        if (range) {
          const match = /^bytes=(\d+)-(\d*)$/i.exec(range.trim())
          if (match?.[1]) {
            const start = Number(match[1])
            const end = match[2]
              ? Math.min(Number(match[2]), bytes.byteLength - 1)
              : bytes.byteLength - 1
            if (start >= bytes.byteLength || end < start) {
              return new Response(null, {
                status: 416,
                headers: { 'Content-Range': `bytes */${bytes.byteLength}` },
              })
            }
            const slice = bytes.slice(start, end + 1)
            const rangeHeaders = {
              ...baseHeaders,
              'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
              'Content-Length': String(slice.byteLength),
            }
            return new Response(method === 'HEAD' ? null : slice, {
              status: 206,
              headers: rangeHeaders,
            })
          }
        }
        const fullHeaders = { ...baseHeaders, 'Content-Length': String(bytes.byteLength) }
        return new Response(method === 'HEAD' ? null : new Uint8Array(bytes), {
          status: 200,
          headers: fullHeaders,
        })
      }
      if (rest.endsWith('/asides')) return jsonResponse(asides.get(rest.split('/')[0] ?? '') ?? [])
      if (rest.endsWith('/flags')) return jsonResponse(flags.get(rest.split('/')[0] ?? '') ?? [])
      if (rest.endsWith('/fixes')) {
        const own = fixes.get(rest.split('/')[0] ?? '') ?? []
        return jsonResponse(own.map(({ ref: _ref, before: _before, ...fix }) => fix))
      }
      if (rest.includes('/')) return new Response(new Uint8Array([0x89]), { status: 200 })
      const book = books.get(rest)
      return book ? jsonResponse(book) : jsonResponse({ error: 'Unknown book' }, 404)
    }

    if (method === 'GET' && pathname === '/api/overview') return jsonResponse(state.overview)
    if (method === 'POST' && pathname === '/api/overview/refresh') {
      state.overview = { ...state.overview, writing: true }
      return jsonResponse(state.overview, 202)
    }
    if (method === 'GET' && pathname === '/api/home') return jsonResponse(state.home)
    if (pathname === '/api/cover' && (method === 'POST' || method === 'DELETE')) {
      const index = state.notebooks.findIndex((nb) => nb.id === nestedNotebook)
      const current = state.notebooks[index] ?? makeNotebook()
      const updated: NotebookDto = {
        ...current,
        coverUrl:
          method === 'POST' ? `/api/notebooks/${encodeURIComponent(current.id)}/cover?v=1` : null,
      }
      if (index >= 0) state.notebooks[index] = updated
      return jsonResponse(updated)
    }

    if (method === 'GET' && pathname === '/api/status') {
      const own = state.notebooks.find((nb) => nb.id === nestedNotebook)?.defaultModel ?? null
      const dto: StatusDto = {
        sources: state.sources,
        providers: state.providers,
        defaultModel: resolveModelChoice(
          [
            own ? { level: 'notebook', choice: own } : null,
            state.globalDefault ? { level: 'global', choice: state.globalDefault } : null,
          ],
          state.providers,
        ),
        capabilities: { podcast: state.podcastCapability },
      }
      return jsonResponse(dto)
    }

    if (pathname === '/api/settings' && (method === 'GET' || method === 'PUT')) {
      if (method === 'PUT') {
        const update = body as UpdateSettingsRequest
        if (update.defaultModel !== undefined) state.globalDefault = update.defaultModel
        if (update.backgroundModel !== undefined) state.backgroundModel = update.backgroundModel
        if (update.showThinking !== undefined) state.showThinking = update.showThinking
      }
      const global = state.globalDefault
      const dto: SettingsDto = {
        showThinking: state.showThinking,
        defaultModel: global,
        backgroundModel: state.backgroundModel,
        resolved: resolveModelChoice(
          [global ? { level: 'global', choice: global } : null],
          state.providers,
        ),
      }
      return jsonResponse(dto)
    }

    if (method === 'GET' && pathname === '/api/build') {
      return jsonResponse(state.build)
    }

    if (method === 'GET' && pathname === '/api/providers') {
      return jsonResponse(state.providers)
    }

    if (method === 'GET' && pathname === '/api/sources') {
      return jsonResponse(state.sources)
    }

    if (method === 'POST' && pathname === '/api/sources') {
      const req = body as AddSourceRequest
      const created = makeSource({
        id: req.id,
        kind: req.kind ?? 'folder',
        rootPath: req.path,
        ignore: req.ignore ?? [],
        roles: req.roles ?? [],
        git:
          req.kind === 'git'
            ? { branch: 'main', head: '0000000', uncommitted: 0, changes: [] }
            : null,
      })
      state.sources.push(created)
      return jsonResponse(created, 201)
    }

    if (method === 'POST' && pathname === '/api/sources/clone') {
      const req = body as CloneSourceRequest
      const created = makeSource({
        id: req.id,
        rootPath: `/data/repos/${req.id}`,
        ignore: req.ignore ?? [],
        roles: req.roles ?? [],
        git: { branch: 'main', head: '1111111', uncommitted: 0, changes: [] },
        editable: false,
        remote: { url: req.url, pulledAt: '2026-11-28T10:00:00.000Z', error: null },
      })
      state.sources.push(created)
      return jsonResponse(created, 201)
    }

    const sourcePullMatch = /^\/api\/sources\/([^/]+)\/pull$/.exec(pathname)
    if (method === 'POST' && sourcePullMatch) {
      const source = state.sources.find(
        (s) => s.id === decodeURIComponent(sourcePullMatch[1] ?? ''),
      )
      if (!source?.remote) return jsonResponse({ error: 'Nothing to pull' }, 400)
      const result: PullResultDto = {
        changed: true,
        head: '2222222abc',
        pulledAt: '2026-11-28T11:00:00.000Z',
        index: { added: 1, updated: 2, removed: 0, unchanged: 39, chunks: 215 },
      }
      return jsonResponse(result)
    }

    if (method === 'POST' && pathname === '/api/sources/upload') {
      const req = body as UploadSourceRequest
      if (state.sources.some((s) => s.id === req.id)) {
        return jsonResponse({ error: `Source already exists: ${req.id}` }, 400)
      }
      const created = makeSource({
        id: req.id,
        kind: 'file',
        rootPath: `/data/uploads/${req.id}`,
        roles: [],
        files: 1,
        git: null,
        file: { path: req.name, bytes: new TextEncoder().encode(req.text).length },
        manifest: null,
        watching: false,
      })
      state.sources.push(created)
      return jsonResponse(created, 201)
    }

    const sourceIndexMatch = /^\/api\/sources\/([^/]+)\/index$/.exec(pathname)
    if (method === 'POST' && sourceIndexMatch) {
      const result: IndexResultDto = {
        added: 0,
        updated: 1,
        removed: 0,
        unchanged: 41,
        chunks: 210,
        durationMs: 12,
      }
      return jsonResponse(result)
    }

    const sourceMatch = /^\/api\/sources\/([^/]+)$/.exec(pathname)
    if (method === 'DELETE' && sourceMatch) {
      const id = decodeURIComponent(sourceMatch[1] ?? '')
      const idx = state.sources.findIndex((s) => s.id === id)
      if (idx >= 0) state.sources.splice(idx, 1)
      return new Response(null, { status: 204 })
    }

    if (method === 'GET' && pathname === '/api/files' && nestedNotebook !== null) {
      const q = (searchParams.get('q') ?? '').trim().toLowerCase()
      let items: NotebookFileDto[]
      if (options.notebookFiles !== undefined) {
        items = [...options.notebookFiles]
      } else {
        items = []
        const seen = new Set<string>()
        for (const [bookId, book] of books) {
          for (const ch of book.chapters) {
            const chNum = /^ch0*(\d+)$/.exec(ch.id)?.[1]
            const chLabel = chNum ? `Ch. ${chNum}` : ch.title
            for (const sec of ch.sections) {
              const ref = `${bookId}:${sec.file}`
              seen.add(ref)
              items.push({
                ref,
                sourceId: bookId,
                sourceKind: 'book',
                path: sec.file,
                title: sec.title,
                detail: sec.pages ? `${chLabel} · p. ${sec.pages}` : chLabel,
              })
            }
          }
        }
        for (const file of state.files.values()) {
          const ref = `${file.sourceId}:${file.path}`
          if (seen.has(ref)) continue
          seen.add(ref)
          const src = state.sources.find((s) => s.id === file.sourceId)
          items.push({
            ref,
            sourceId: file.sourceId,
            sourceKind: src?.kind ?? 'git',
            path: file.path,
            title: null,
            detail: null,
          })
        }
      }
      const filtered =
        q.length === 0
          ? items
          : items.filter(
              (item) =>
                item.ref.toLowerCase().includes(q) ||
                (item.title?.toLowerCase().includes(q) ?? false) ||
                (item.detail?.toLowerCase().includes(q) ?? false),
            )
      return jsonResponse(filtered)
    }

    if (method === 'GET' && pathname === '/api/files') {
      const ref = searchParams.get('ref') ?? ''
      const { baseRef, range } = parseFileRef(ref)
      const file = state.files.get(ref) ?? state.files.get(baseRef)
      if (!file) {
        return jsonResponse({ error: `File not found: ${ref}` }, 404)
      }
      const dto: FileDto = { ...file, ref, range: range ?? file.range }
      return jsonResponse(dto)
    }

    if (method === 'GET' && pathname === '/api/list') {
      const ref = searchParams.get('ref') ?? ''
      const dir = state.directories.get(ref)
      if (!dir) {
        return jsonResponse({ ref, entries: [] } satisfies ListDto)
      }
      return jsonResponse(dir)
    }

    if (method === 'GET' && pathname === '/api/search') {
      const q = (searchParams.get('q') ?? '').toLowerCase()
      const hits = state.searchHits.filter(
        (h) => h.path.toLowerCase().includes(q) || h.snippet.toLowerCase().includes(q),
      )
      return jsonResponse(hits)
    }

    if (method === 'GET' && pathname === '/api/threads') {
      return jsonResponse([...state.threads])
    }

    if (method === 'POST' && pathname === '/api/threads') {
      await state.onCreateThread?.()
      const req = (body ?? {}) as CreateThreadRequest
      const id = `thread-${nextThreadSeq++}`
      const now = new Date().toISOString()
      const thread: ThreadDto = {
        id,
        notebookId: nestedNotebook ?? 'default',
        title: null,
        provider: req.provider ?? state.providers.find((p) => p.available)?.id ?? null,
        model: req.model ?? null,
        effort: req.effort ?? null,
        fastMode: req.fastMode ?? false,
        createdAt: now,
        updatedAt: now,
        running: false,
      }
      state.threads.unshift(thread)
      state.messagesByThread.set(id, [])
      return jsonResponse(thread, 201)
    }

    const threadTurnMatch = /^\/api\/threads\/([^/]+)\/turn$/.exec(pathname)
    if (threadTurnMatch) {
      const id = decodeURIComponent(threadTurnMatch[1] ?? '')
      if (method === 'POST') {
        if (state.onPostTurn) {
          return state.onPostTurn(id, body as TurnRequest, signal)
        }
        const sse = createSseStream()
        sse.close()
        return sseResponse(sse.stream)
      }
      if (method === 'GET') {
        if (state.onAttachTurn) {
          return state.onAttachTurn(id, signal)
        }
        return jsonResponse({ error: 'No running turn' }, 404)
      }
    }

    const threadCancelMatch = /^\/api\/threads\/([^/]+)\/cancel$/.exec(pathname)
    if (method === 'POST' && threadCancelMatch) {
      const id = decodeURIComponent(threadCancelMatch[1] ?? '')
      if (state.onCancelTurn) {
        return jsonResponse(await state.onCancelTurn(id))
      }
      return jsonResponse({ cancelled: true })
    }

    const threadMatch = /^\/api\/threads\/([^/]+)$/.exec(pathname)
    if (threadMatch) {
      const id = decodeURIComponent(threadMatch[1] ?? '')
      if (method === 'GET') {
        const thread = state.threads.find((t) => t.id === id)
        if (!thread) return jsonResponse({ error: `Thread not found: ${id}` }, 404)
        const dto: ThreadDetailDto = {
          thread,
          messages: state.messagesByThread.get(id) ?? [],
        }
        return jsonResponse(dto)
      }
      if (method === 'PATCH') {
        const req = body as UpdateThreadRequest
        const thread = state.threads.find((t) => t.id === id)
        if (!thread) return jsonResponse({ error: `Thread not found: ${id}` }, 404)
        thread.title = req.title
        return jsonResponse(thread)
      }
      if (method === 'DELETE') {
        const idx = state.threads.findIndex((t) => t.id === id)
        if (idx >= 0) state.threads.splice(idx, 1)
        state.messagesByThread.delete(id)
        return new Response(null, { status: 204 })
      }
    }

    if (method === 'GET' && pathname === '/api/flashcards/due') {
      const filterArtifactId = searchParams.get('artifactId') ?? undefined
      return jsonResponse(buildFakeDueQueue(filterArtifactId))
    }

    const cardReviewMatch = /^\/api\/artifacts\/([^/]+)\/cards\/(\d+)\/review$/.exec(pathname)
    if (method === 'POST' && cardReviewMatch) {
      const id = decodeURIComponent(cardReviewMatch[1] ?? '')
      const cardIndex = Number.parseInt(cardReviewMatch[2] ?? '', 10)
      const artifact = state.artifacts.find((a) => a.id === id)
      if (artifact?.kind !== 'flashcards') {
        return jsonResponse({ error: `Artifact not found: ${id}` }, 404)
      }
      const req = body as ReviewFlashcardRequest
      const nowMs = Date.now()
      const prev = getSchedule(id, cardIndex, nowMs)
      const intervalMs = RATING_INTERVALS[req.rating]
      const nextDueAt = new Date(nowMs + intervalMs).toISOString()
      const nextState =
        req.rating === 'easy'
          ? 'review'
          : prev.state === 'review' && req.rating === 'again'
            ? 'relearning'
            : 'learning'
      const nextSchedule: FlashcardScheduleDto = {
        ...prev,
        state: nextState,
        dueAt: nextDueAt,
        reps: prev.reps + 1,
        lapses: prev.lapses + (prev.state === 'review' && req.rating === 'again' ? 1 : 0),
        lastReviewAt: new Date(nowMs).toISOString(),
        isDue: false,
      }
      const key = `${id}:${cardIndex}`
      const reviewId = `review-${flashcardReviews.length + 1}`
      flashcardReviews.push({
        id: reviewId,
        key,
        rating: req.rating,
        prior: flashcardSchedules.get(key),
      })
      flashcardSchedules.set(key, nextSchedule)
      const response: ReviewFlashcardResponse = {
        reviewId,
        schedule: nextSchedule,
        previews: makeFakePreviews(nowMs),
      }
      return jsonResponse(response)
    }

    const deckProgressMatch = /^\/api\/artifacts\/([^/]+)\/progress$/.exec(pathname)
    if (method === 'GET' && deckProgressMatch) {
      const id = decodeURIComponent(deckProgressMatch[1] ?? '')
      const artifact = state.artifacts.find((a) => a.id === id)
      if (artifact?.kind !== 'flashcards') {
        return jsonResponse({ error: `Flashcard deck not found: ${id}` }, 404)
      }
      return jsonResponse(buildFakeDeckProgress(id, artifact.payload.cards.length))
    }

    const undoReviewMatch = /^\/api\/artifacts\/([^/]+)\/cards\/(\d+)\/reviews\/([^/]+)$/.exec(
      pathname,
    )
    if (method === 'DELETE' && undoReviewMatch) {
      const id = decodeURIComponent(undoReviewMatch[1] ?? '')
      const cardIndex = Number.parseInt(undoReviewMatch[2] ?? '', 10)
      const reviewId = decodeURIComponent(undoReviewMatch[3] ?? '')
      const key = `${id}:${cardIndex}`
      const newest = flashcardReviews.findLast((r) => r.key === key)
      if (newest?.id !== reviewId) {
        return jsonResponse({ error: `Review ${reviewId} is not the newest rating` }, 409)
      }
      flashcardReviews.splice(flashcardReviews.indexOf(newest), 1)
      if (newest.prior) flashcardSchedules.set(key, newest.prior)
      else flashcardSchedules.delete(key)
      const nowMs = Date.now()
      return jsonResponse({
        schedule: getSchedule(id, cardIndex, nowMs),
        previews: makeFakePreviews(nowMs),
      })
    }

    if (method === 'GET' && pathname === '/api/artifacts') {
      return jsonResponse(
        state.artifacts.map((a) => {
          if (a.kind !== 'flashcards') return toArtifactSummary(a)
          const q = buildFakeDueQueue(a.id)
          return toArtifactSummary(a, { dueCount: q.dueCount, nextDueAt: q.nextDueAt })
        }),
      )
    }

    const missedMatch = /^\/api\/artifacts\/([^/]+)\/missed-cards$/.exec(pathname)
    if (missedMatch && (method === 'GET' || method === 'POST')) {
      const id = decodeURIComponent(missedMatch[1] ?? '')
      const quiz = state.artifacts.find((a) => a.id === id)
      if (quiz?.kind !== 'quiz') return jsonResponse({ error: `Not a quiz: ${id}` }, 400)
      if (method === 'GET') return jsonResponse(missedCardsOf(id))
      const current = missedCardsOf(id)
      const fresh = (body as { questions: number[] }).questions.filter(
        (i) => !current.questions.includes(i),
      )
      const cards = fresh.flatMap((i) => {
        const q = quiz.payload.questions[i]
        return q
          ? [{ front: q.prompt, back: q.choices[q.answer] ?? '', citations: q.citations }]
          : []
      })
      const existing = current.deck && state.artifacts.find((a) => a.id === current.deck?.id)
      let deckId: string
      if (existing?.kind === 'flashcards') {
        existing.payload.cards.push(...cards)
        existing.itemCount = existing.payload.cards.length
        deckId = existing.id
      } else {
        deckId = `missed-${id}`
        state.artifacts.push(
          makeFlashcardsArtifact({
            id: deckId,
            title: `Missed: ${quiz.title}`,
            itemCount: cards.length,
            payload: { cards },
          }),
        )
      }
      missedDecks.set(id, { deckId, questions: [...current.questions, ...fresh] })
      return jsonResponse(
        { ...missedCardsOf(id), added: cards.length },
        cards.length > 0 ? 201 : 200,
      )
    }

    const attemptMatch = /^\/api\/artifacts\/([^/]+)\/attempts$/.exec(pathname)
    if (method === 'POST' && attemptMatch) {
      const id = decodeURIComponent(attemptMatch[1] ?? '')
      const artifact = state.artifacts.find((a) => a.id === id)
      if (!artifact) {
        return jsonResponse({ error: `Artifact not found: ${id}` }, 404)
      }
      const req = body as SubmitAttemptRequest
      let score: number
      if (artifact.kind === 'quiz') {
        const questions = artifact.payload.questions
        let correct = 0
        for (let i = 0; i < questions.length; i++) {
          if (req.answers[i] === questions[i]?.answer) correct++
        }
        score = questions.length > 0 ? correct / questions.length : 0
      } else {
        const known = req.answers.filter((a) => a === 1).length
        score = req.answers.length > 0 ? known / req.answers.length : 0
      }
      const attempt: AttemptDto = {
        id: nextAttemptSeq++,
        answers: req.answers,
        ...(req.confidence ? { confidence: req.confidence } : {}),
        ...(req.typed ? { typed: req.typed } : {}),
        score,
        createdAt: new Date().toISOString(),
        revision: artifact.revision ?? 1,
      }
      artifact.attempts.unshift(attempt)
      artifact.attemptCount = artifact.attempts.length
      artifact.lastScore = score
      return jsonResponse(attempt, 201)
    }

    const artifactMatch = /^\/api\/artifacts\/([^/]+)$/.exec(pathname)
    if (artifactMatch) {
      const id = decodeURIComponent(artifactMatch[1] ?? '')
      if (method === 'GET') {
        const artifact = state.artifacts.find((a) => a.id === id)
        if (!artifact) return jsonResponse({ error: `Artifact not found: ${id}` }, 404)
        if (artifact.kind === 'flashcards') {
          const q = buildFakeDueQueue(artifact.id)
          return jsonResponse({ ...artifact, dueCount: q.dueCount, nextDueAt: q.nextDueAt })
        }
        return jsonResponse(artifact)
      }
      if (method === 'DELETE') {
        const idx = state.artifacts.findIndex((a) => a.id === id)
        if (idx >= 0) state.artifacts.splice(idx, 1)
        return new Response(null, { status: 204 })
      }
    }

    const explorerMatch = /^\/api\/explorers\/([^/]+)(\/state)?$/.exec(pathname)
    if (explorerMatch) {
      const explorer = state.explorers.get(decodeURIComponent(explorerMatch[1] ?? ''))
      if (!explorer) return jsonResponse({ error: 'Explorer not found' }, 404)
      if (!explorerMatch[2] && method === 'GET') return jsonResponse(explorer)
      if (!explorerMatch[2] && method === 'DELETE') {
        state.explorers.delete(explorer.id)
        for (const [bookId, list] of asides) {
          asides.set(
            bookId,
            list.map((a) => (a.explorer?.id === explorer.id ? { ...a, explorer: null } : a)),
          )
        }
        return jsonResponse({ ok: true })
      }
      if (explorerMatch[2] && method === 'PUT') {
        const next =
          typeof body === 'object' && body !== null && 'state' in body ? body.state : null
        state.explorers.set(explorer.id, { ...explorer, state: next })
        return jsonResponse({ ok: true })
      }
    }

    if (/^\/api\/threads\/[^/]+\/explorer-reports$/.test(pathname) && method === 'POST') {
      return jsonResponse({ ok: true })
    }

    if (pathname === '/api/podcasts' && method === 'GET') {
      const list: PodcastSummaryDto[] = [...state.podcasts.values()].map(
        ({ script: _s, provenance: _p, audioUrl: _a, ...summary }) => summary,
      )
      return jsonResponse(list)
    }

    if (pathname === '/api/podcasts' && method === 'POST') {
      if (!state.podcastCapability.available) {
        return jsonResponse({ error: state.podcastCapability.reason ?? 'Unavailable' }, 503)
      }
      const req = body as CreatePodcastRequest
      const id = `pod-${state.podcasts.size + 1}`
      const now = new Date().toISOString()
      const created: PodcastDto = {
        id,
        notebookId: nestedNotebook ?? 'default',
        threadId: req.threadId ?? null,
        title: req.title ?? 'Audio overview',
        status: 'queued',
        stageDetail: 'Queued',
        progressDone: 0,
        progressTotal: 0,
        scope: req.scope ?? {},
        options: {
          length: req.length ?? 'standard',
          ...(req.focus ? { focus: req.focus } : {}),
          speakers: [
            { speaker: 'Host1', name: 'Alex', voice: req.voices?.[0] ?? 'Callirrhoe' },
            { speaker: 'Host2', name: 'Sam', voice: req.voices?.[1] ?? 'Umbriel' },
          ],
        },
        durationSec: null,
        bytes: null,
        model: null,
        ttsModel: 'gemini-3.8-flash-tts',
        error: null,
        files: 0,
        staleFiles: 0,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        script: null,
        provenance: [],
        audioUrl: null,
      }
      state.podcasts.set(id, created)
      return jsonResponse(created, 202)
    }

    const podcastActionMatch = /^\/api\/podcasts\/([^/]+)(\/cancel|\/retry)?$/.exec(pathname)
    if (podcastActionMatch) {
      const id = decodeURIComponent(podcastActionMatch[1] ?? '')
      const action = podcastActionMatch[2] ?? ''
      const podcast = state.podcasts.get(id)
      if (!podcast) return jsonResponse({ error: 'Podcast not found' }, 404)
      if (!action && method === 'GET') return jsonResponse(podcast)
      if (!action && method === 'DELETE') {
        state.podcasts.delete(id)
        return jsonResponse({ ok: true })
      }
      if (action === '/cancel' && method === 'POST') {
        const next: PodcastDto = {
          ...podcast,
          status: 'cancelled',
          stageDetail: 'Cancelled',
          error: 'Cancelled',
        }
        state.podcasts.set(id, next)
        return jsonResponse(next)
      }
      if (action === '/retry' && method === 'POST') {
        const next: PodcastDto = {
          ...podcast,
          status: 'queued',
          stageDetail: 'Queued',
          error: null,
        }
        state.podcasts.set(id, next)
        return jsonResponse(next, 202)
      }
    }

    routeProblems.push(`${method} ${url.pathname}: the fake API doesn't handle it`)
    return jsonResponse({ error: `Unhandled fakeApi route: ${method} ${pathname}` }, 500)
  }

  return api
}
