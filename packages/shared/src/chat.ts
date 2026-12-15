import type { QuizConfidence } from './artifacts.ts'

export type ChatEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'model'; model: string }
  | { type: 'text'; text: string }
  | {
      type: 'thinking'
      text: string
      /** Answer text offset when the segment began; set by Corvus, not providers. */
      at?: number
      durationMs?: number
    }
  | {
      type: 'tool_call'
      id: string
      name: string
      input: unknown
      /** Answer text offset when the call was made; set by Corvus, not providers. */
      at?: number
      startedAt?: number
    }
  | {
      type: 'tool_result'
      id: string
      output: string
      isError: boolean
      durationMs?: number
    }
  /** Live progress for tool input before `tool_call` arrives; never stored. */
  | { type: 'tool_input'; id: string; name: string; chars: number }
  | {
      type: 'done'
      status: 'completed' | 'interrupted' | 'failed'
      error?: string
      durationMs?: number
    }

export type TurnStreamEvent =
  | { type: 'user_message'; message: MessageDto }
  | { type: 'event'; event: ChatEvent }
  | { type: 'assistant_message'; message: MessageDto }
  | { type: 'error'; error: string }

export type ThreadDto = {
  id: string
  notebookId: string
  title: string | null
  provider: string | null
  model: string | null
  effort: string | null
  fastMode: boolean
  createdAt: string
  updatedAt: string
  running: boolean
}

export type MessageDto = {
  id: number
  threadId: string
  role: 'user' | 'assistant'
  content: string
  events: ChatEvent[]
  model: string | null
  effort: string | null
  fastMode: boolean
  createdAt: string
}

export type ThreadDetailDto = { thread: ThreadDto; messages: MessageDto[] }

export type CreateThreadRequest = {
  provider?: string
  model?: string
  effort?: string
  fastMode?: boolean
}

export type UpdateThreadRequest = {
  title: string
}

export type ReadingContext = {
  bookId: string
  chapter: string
  section?: string | null
  block?: string | null
}

/** Only screen-visible state goes in: `answer` once checked, or `revealed` once flipped. */
export type ReviewContext = {
  artifactId: string
  item?: number | null
  answer?: number | null
  revealed?: boolean
  /** What the learner typed: on a flashcard before turning it, on a quiz question before the choices. */
  typed?: string
  /** A quiz question whose choices stay hidden until the learner has answered from memory. */
  choicesHidden?: boolean
  /** How sure the learner said they were of a checked quiz answer. */
  confidence?: QuizConfidence
}

export type TurnRequest = {
  text: string
  provider?: string
  model?: string
  effort?: string
  fastMode?: boolean
  /** Re-answers the thread's last user message; only the newest consecutive answer counts in history. */
  retry?: boolean
  /** The device's IANA time zone, so the agent's "today" and dates match the learner's. */
  timeZone?: string
  reading?: ReadingContext
  review?: ReviewContext
}
