import { describe, expect, it } from 'vitest'
import {
  chatDraftKey,
  EMPTY_CHAT_DRAFT,
  parseChatDrafts,
  restoreUnsent,
  unsentNotice,
} from './chatDrafts.logic.ts'

const disks = { ref: 'bk:ch06/01-disks.md#bdddddd', label: 'Disks · p. 248', quote: 'hold sectors' }

describe('chatDraftKey', () => {
  it('keeps a chat, a new chat and a new chat beside the Reader apart', () => {
    const keys = [
      chatDraftKey('nb', 't1', false),
      chatDraftKey('nb', 't1', true),
      chatDraftKey('nb', null, false),
      chatDraftKey('nb', null, true),
      chatDraftKey('other', null, false),
    ]
    expect(keys[0]).toBe(keys[1])
    expect(new Set(keys).size).toBe(4)
  })
})

describe('restoreUnsent', () => {
  it('puts the question back with its passages as chips', () => {
    const prompt = `About \`${disks.ref}\` (${disks.label}):\n> ${disks.quote}\n\nWhy sectors?`
    expect(restoreUnsent(EMPTY_CHAT_DRAFT, prompt, 'Server down')).toEqual({
      text: 'Why sectors?',
      context: [disks],
      unsent: 'Server down',
    })
  })

  it('keeps what was typed since, after the refused question', () => {
    const typed = { text: 'And tracks?', context: [disks], unsent: null }
    const restored = restoreUnsent(typed, 'What is a sector?', 'Busy')
    expect(restored.text).toBe('What is a sector?\n\nAnd tracks?')
    expect(restored.context).toEqual([disks])
  })

  it('ignores blank leftovers', () => {
    const typed = { text: '  \n', context: [], unsent: null }
    expect(restoreUnsent(typed, 'What is a sector?', 'Busy').text).toBe('What is a sector?')
  })
})

describe('unsentNotice', () => {
  it('says why, in a sentence, and where the question went', () => {
    expect(unsentNotice("Can't reach the Corvus server.")).toBe(
      "Not sent. Can't reach the Corvus server. Your question is back in the box below.",
    )
    expect(unsentNotice('Invalid model')).toBe(
      'Not sent. Invalid model. Your question is back in the box below.',
    )
  })

  it('explains a chat that is still answering', () => {
    expect(unsentNotice('A turn is already in progress for thread: t1')).toContain(
      'Corvus is still answering in this chat',
    )
  })
})

describe('parseChatDrafts', () => {
  it('keeps well-formed drafts and drops the rest', () => {
    expect(
      parseChatDrafts({
        a: { text: 'hi', context: [disks, { ref: 1 }], unsent: null },
        b: { text: '', context: [], unsent: null },
        c: { text: 5 },
        d: 'nope',
        e: { text: '', context: [{ ref: '#tag', label: '#tag', quote: null, kind: 'tag' }] },
      }),
    ).toEqual({
      a: { text: 'hi', context: [disks], unsent: null },
      e: {
        text: '',
        context: [{ ref: '#tag', label: '#tag', quote: null, kind: 'tag' }],
        unsent: null,
      },
    })
  })

  it('reads garbage as no drafts', () => {
    expect(parseChatDrafts(null)).toEqual({})
    expect(parseChatDrafts([1, 2])).toEqual({})
  })
})
