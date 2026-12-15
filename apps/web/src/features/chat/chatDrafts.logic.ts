import type { ChatContext } from '../../state/draft.ts'
import { mergeContext, splitContextPrompt } from './context.logic.ts'

export type ChatDraft = {
  readonly text: string
  readonly context: readonly ChatContext[]
  /** Why the last question typed here never reached the server, until the next send. */
  readonly unsent: string | null
}

export const EMPTY_CHAT_DRAFT: ChatDraft = { text: '', context: [], unsent: null }

export function chatDraftKey(notebookId: string, threadId: string | null, beside: boolean): string {
  if (threadId !== null) return `${notebookId}:${threadId}`
  return beside ? `${notebookId}:new:beside` : `${notebookId}:new`
}

export function isEmptyChatDraft(draft: ChatDraft): boolean {
  return draft.text.length === 0 && draft.context.length === 0 && draft.unsent === null
}

/** Puts a question the server refused back, ahead of anything typed since, with its context chips. */
export function restoreUnsent(draft: ChatDraft, prompt: string, error: string): ChatDraft {
  const { context, text } = splitContextPrompt(prompt)
  const typed = draft.text.trim()
  return {
    text: typed.length === 0 ? text : `${text}\n\n${draft.text}`,
    context: mergeContext(context, draft.context),
    unsent: error,
  }
}

export function unsentNotice(error: string): string {
  const reason = /already in progress/i.test(error)
    ? 'Corvus is still answering in this chat, maybe in another tab.'
    : /[.!?]$/.test(error.trim())
      ? error.trim()
      : `${error.trim()}.`
  return `Not sent. ${reason} Your question is back in the box below.`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseContext(value: unknown): ChatContext | null {
  if (!isRecord(value)) return null
  const { ref, label, quote, kind } = value
  if (typeof ref !== 'string' || typeof label !== 'string') return null
  if (quote !== null && typeof quote !== 'string') return null
  const item: ChatContext = { ref, label, quote }
  if (
    kind === 'passage' ||
    kind === 'file' ||
    kind === 'section' ||
    kind === 'source' ||
    kind === 'tag' ||
    kind === 'tool' ||
    kind === 'explorer'
  ) {
    return { ...item, kind }
  }
  return item
}

function parseChatDraft(value: unknown): ChatDraft | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null
  const context = Array.isArray(value.context)
    ? value.context.map(parseContext).filter((c): c is ChatContext => c !== null)
    : []
  const unsent = typeof value.unsent === 'string' ? value.unsent : null
  const draft = { text: value.text, context, unsent }
  return isEmptyChatDraft(draft) ? null : draft
}

export function parseChatDrafts(value: unknown): Record<string, ChatDraft> {
  if (!isRecord(value)) return {}
  const drafts: Record<string, ChatDraft> = {}
  for (const [key, raw] of Object.entries(value)) {
    const draft = parseChatDraft(raw)
    if (draft) drafts[key] = draft
  }
  return drafts
}
