export type BookSectionDto = {
  file: string
  slug: string
  title: string
  block: string
  pages: string | null
  anchors: string[]
  generated?: boolean
}

export type BookChapterDto = {
  id: string
  title: string
  block: string
  pages: string | null
  front: string
  anchors?: string[]
  sections: BookSectionDto[]
}

export type BookDto = {
  id: string
  title: string
  author: string
  fromPdf: boolean
  chapters: BookChapterDto[]
}

export type AsideDto = {
  id: string
  bookId: string
  block: string
  file: string
  scope: 'paragraph' | 'section' | 'chapter'
  kind: 'explain' | 'update'
  title: string
  body: string
  /** Cited book blocks, with its own `block` first. */
  cites: string[]
  outside: { title: string; url: string; by: string | null }[]
  explorer: { id: string; title: string; caption: string; kitVersion: string } | null
  sourceThreadId: string | null
  createdAt: string
  createdBy: string
  stale: boolean
  /** True when the aside's anchor block no longer exists (renders at section top). */
  missing: boolean
}

export type CreateAsideRequest = {
  /** Block id (`b5d20aa`) or book ref (`book:ch06/01-x.md#L20-28`). */
  at: string
  title: string
  body: string
  kind?: 'explain' | 'update'
  explorerId?: string | null
  sourceThreadId?: string | null
}

export type CreateAsideResponse = { id: string; bookId: string; block: string; file: string }

export type AnnotationDto = {
  id: string
  sourceId: string
  path: string
  block: string
  quote: string | null
  tags: string[]
  note: string
  createdAt: string
  updatedAt: string
  stale: boolean
}

export type CreateAnnotationRequest = {
  sourceId: string
  block: string
  quote?: string | null
  tags?: string[]
  note?: string
}

export type UpdateAnnotationRequest = { tags?: string[]; note?: string; quote?: string | null }

export type TagCountDto = { tag: string; count: number }

export type ReadingProgressDto = {
  chapter: string
  lastFile: string | null
  block: string | null
  opened: string[]
  scroll: Record<string, number>
  updatedAt: string
}

export const RECALL_OUTCOMES = ['solid', 'partial', 'shaky'] as const
export type RecallOutcome = (typeof RECALL_OUTCOMES)[number]

/** A book section's recall record: its newest checked recall and when it is due again. */
export type SectionRecallDto = {
  chapter: string
  file: string
  outcome: RecallOutcome
  peeked: boolean
  gaps: string
  recalledAt: string
  attempts: number
  dueAt: string
}

/** A section recall that is due again, with what Daily review shows and opens. */
export type DueRecallDto = SectionRecallDto & {
  bookId: string
  bookTitle: string
  chapterTitle: string
  sectionTitle: string
}

export type DueRecallsResponse = {
  /** Due recalls across the notebook's books, longest overdue first. */
  items: DueRecallDto[]
  /** When the next not-yet-due recall falls due, if any. */
  nextDueAt: string | null
}

/** Warm-up questions asked about a book section before reading it, the newest set per section. */
export type SectionWarmupDto = {
  chapter: string
  file: string
  questions: string[]
  createdAt: string
}

/** A key term of a book: a short definition and the paragraph (block) that introduces it. */
export const TERM_RESULTS = ['knew', 'muddled', 'missed'] as const
export type TermResult = (typeof TERM_RESULTS)[number]

/** How the learner did the last times a key term was tested (a drill or a recall check). */
type TermGraspDto = {
  last: TermResult
  /** Times tested, and how many of those were muddled or missed. */
  tested: number
  slipped: number
  /** Times known in a row since the term last slipped (0 when the last result was a slip). */
  streak: number
  testedAt: string
}

export type BookTermDto = {
  id: string
  term: string
  definition: string
  chapter: string
  file: string
  block: string
  createdAt: string
  updatedAt: string
  /** Null for a term never tested. */
  grasp: TermGraspDto | null
}

/** A term the learner muddled or missed the last time it was tested. */
export function isShakyTerm(term: Pick<BookTermDto, 'grasp'>): boolean {
  return term.grasp !== null && term.grasp.last !== 'knew'
}

/** Days after a test that a shaky term comes back in Daily review. */
export const TERM_RETEST_DAYS = { missed: 1, muddled: 3 } as const

/**
 * Days after each "knew" in a row that a term which slipped before comes back to check it stuck.
 * Known once more after the last of these, it counts as settled and stops coming back.
 */
export const TERM_CONFIRM_DAYS = [7, 21] as const

/** A term that slipped before and was known since, but not yet often enough to count as settled. */
export function isConfirmingTerm(term: Pick<BookTermDto, 'grasp'>): boolean {
  const grasp = term.grasp
  return (
    grasp !== null &&
    grasp.last === 'knew' &&
    grasp.slipped > 0 &&
    grasp.streak >= 1 &&
    grasp.streak <= TERM_CONFIRM_DAYS.length
  )
}

/**
 * When a term is due to be tested again: a shaky one soon, one known since slipping after a
 * growing gap. Null for an untested term, one known without ever slipping, or a settled one.
 */
export function termDueAt(term: Pick<BookTermDto, 'grasp'>): string | null {
  const grasp = term.grasp
  if (!grasp) return null
  let days: number
  if (grasp.last !== 'knew') days = TERM_RETEST_DAYS[grasp.last]
  else if (isConfirmingTerm(term)) days = TERM_CONFIRM_DAYS[grasp.streak - 1] ?? 0
  else return null
  const at = Date.parse(grasp.testedAt)
  if (Number.isNaN(at)) return null
  return new Date(at + days * 24 * 60 * 60 * 1000).toISOString()
}

export type DueTermDto = BookTermDto & {
  bookId: string
  bookTitle: string
  chapterTitle: string
  dueAt: string
}

export type DueTermsResponse = {
  /** Key terms due again across the notebook's books (shaky ones and checks that known ones stuck), longest overdue first. */
  items: DueTermDto[]
  /** When the next term not yet due falls due, if any. */
  nextDueAt: string | null
}

export type SaveProgressRequest = { file: string; scrollY?: number; block?: string | null }

export type BookFlagDto = {
  id: string
  chapter: string
  block: string | null
  file: string | null
  kind: string
  reason: string
  pdfPage: number
  image: string | null
  status: 'open' | 'accepted' | 'fixed'
  stale: boolean
  agentEdit: { model: string | null; oldText: string; newText: string } | null
}

export type BookFixDto = {
  id: string
  chapter: string
  block: string
  file: string | null
  createdAt: string
}

export type BlockFixRequest = {
  text: string
  /** Replaces this block and the one above it as one block keeping the upper block's id. */
  joinAbove?: boolean
}

export type BlockAskRequest = { provider?: string; model?: string }

export type BlockAnswerDto = {
  ok: boolean
  reasons: string[]
  changed: boolean
  text: string
}

type SectionSplitDto = {
  block: string
  title: string
}

export type ChapterSplitProposalDto = {
  splits: SectionSplitDto[]
  model: string | null
  costUsd: number | null
}

export type ChapterSplitResultDto = {
  chapter: string
  sections: BookSectionDto[]
}

/** A section the reading plan puts on today's list. */
export type PlanSectionDto = {
  chapter: string
  chapterTitle: string
  file: string
  title: string
}

/**
 * A book's reading plan: finish it by a date, at an even pace through the sections not opened
 * yet, spaced out when there are more days than sections. Days are the learner's own (the
 * request says which day it is and when it began).
 */
export type ReadingPlanDto = {
  bookId: string
  bookTitle: string
  /** YYYY-MM-DD, the last day of the plan. */
  finishBy: string
  totalSections: number
  sectionsLeft: number
  /** Days from today to finishBy, both included; 0 once the date has passed. */
  daysLeft: number
  /** Sections to open today to keep the pace, counting the ones already opened today. */
  todayTarget: number
  openedToday: number
  /**
   * With more days left than sections, the plan asks for one section every this many days, and
   * todayTarget is 0 on the days between; 1 when it asks for at least one a day.
   */
  everyDays: number
  /** YYYY-MM-DD of the next day with a section to read, when today's reading is done. */
  nextReadingDay: string | null
  /** The next sections not opened yet, in book order, as many as today still needs (at most 5). */
  next: PlanSectionDto[]
}

export type SetReadingPlanRequest = { finishBy: string }

/** `operating-systems-notes.md` for a book titled "Operating Systems". */
export function studyNotesFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return `${slug || 'book'}-notes.md`
}
