import { useCallback } from 'react'
import { create } from 'zustand'
import {
  type ChatDraft,
  EMPTY_CHAT_DRAFT,
  isEmptyChatDraft,
  parseChatDrafts,
  restoreUnsent,
} from '../features/chat/chatDrafts.logic.ts'
import type { ChatContext } from './draft.ts'

const STORAGE_KEY = 'corvus-chat-drafts'

type Drafts = Readonly<Record<string, ChatDraft>>

function readDrafts(): Drafts {
  try {
    return parseChatDrafts(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}'))
  } catch {
    return {}
  }
}

function writeDrafts(drafts: Drafts): void {
  try {
    if (Object.keys(drafts).length === 0) window.sessionStorage.removeItem(STORAGE_KEY)
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(drafts))
  } catch {
    // Storage is unavailable or full: the draft still lasts while the page is open.
  }
}

/** What is typed in each chat's composer (and each new chat's), kept for the tab's life. */
const useChatDraftsStore = create<{ drafts: Drafts }>()(() => ({ drafts: readDrafts() }))

export function updateChatDraft(key: string, update: (draft: ChatDraft) => ChatDraft): void {
  const current = useChatDraftsStore.getState().drafts
  const before = current[key] ?? EMPTY_CHAT_DRAFT
  const after = update(before)
  if (after === before) return
  const { [key]: _old, ...rest } = current
  const drafts = isEmptyChatDraft(after) ? rest : { ...rest, [key]: after }
  useChatDraftsStore.setState({ drafts })
  writeDrafts(drafts)
}

export function restoreUnsentQuestion(key: string, prompt: string, error: string): void {
  updateChatDraft(key, (draft) => restoreUnsent(draft, prompt, error))
}

type Update<T> = T | ((current: T) => T)

export function useChatDraftText(key: string): [string, (next: Update<string>) => void] {
  const text = useChatDraftsStore((s) => s.drafts[key]?.text ?? '')
  const setText = useCallback(
    (next: Update<string>) =>
      updateChatDraft(key, (draft) => {
        const value = typeof next === 'function' ? next(draft.text) : next
        return value === draft.text ? draft : { ...draft, text: value }
      }),
    [key],
  )
  return [text, setText]
}

export function useChatDraftContext(
  key: string,
): [readonly ChatContext[], (next: Update<readonly ChatContext[]>) => void] {
  const context = useChatDraftsStore((s) => s.drafts[key]?.context ?? EMPTY_CHAT_DRAFT.context)
  const setContext = useCallback(
    (next: Update<readonly ChatContext[]>) =>
      updateChatDraft(key, (draft) => {
        const value = typeof next === 'function' ? next(draft.context) : next
        return value === draft.context ? draft : { ...draft, context: value }
      }),
    [key],
  )
  return [context, setContext]
}

export function useChatDraftUnsent(key: string): [string | null, () => void] {
  const unsent = useChatDraftsStore((s) => s.drafts[key]?.unsent ?? null)
  const dismiss = useCallback(
    () =>
      updateChatDraft(key, (draft) => (draft.unsent === null ? draft : { ...draft, unsent: null })),
    [key],
  )
  return [unsent, dismiss]
}

export function resetChatDraftsStore(): void {
  useChatDraftsStore.setState({ drafts: readDrafts() })
}
