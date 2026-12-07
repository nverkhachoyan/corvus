import { readFileSync } from 'node:fs'
import { createAcpUpdateNormalizer } from '@corvus/provider-acp/normalizer'
import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import { createStreamState, parseNdjsonLine } from './claude-code.ts'
import { codexReasoningEvents, createCodexReasoningState } from './codex.ts'

/** Real turns recorded through Corvus (M25 step 0), with long tool results trimmed. */
function fixtureLines(name: string): string[] {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
}

/** Thinking, text and tool calls in order, with adjacent deltas of one kind joined. */
function shape(events: readonly ChatEvent[]): string[] {
  const out: string[] = []
  for (const event of events) {
    const kind =
      event.type === 'thinking' || event.type === 'text' || event.type === 'tool_call'
        ? event.type
        : null
    if (kind && out[out.length - 1] !== kind) out.push(kind)
  }
  return out
}

function thinkingText(events: readonly ChatEvent[]): string {
  return events.map((e) => (e.type === 'thinking' ? e.text : '')).join('')
}

describe('Claude Code thinking (recorded with --thinking-display summarized)', () => {
  const lines = fixtureLines('claude-code-thinking.ndjson')
  const state = createStreamState()
  const events = lines.flatMap((line) => parseNdjsonLine(line, state))

  it('streams thinking deltas in order and emits each once', () => {
    const blocks: string[] = []
    for (const line of lines) {
      const parsed: unknown = JSON.parse(line)
      if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) continue
      if (parsed.type !== 'assistant' || !('message' in parsed)) continue
      const message = parsed.message
      if (typeof message !== 'object' || message === null || !('content' in message)) continue
      if (!Array.isArray(message.content)) continue
      for (const block of message.content) {
        if (block?.type === 'thinking' && typeof block.thinking === 'string') {
          blocks.push(block.thinking)
        }
      }
    }
    expect(blocks.length).toBeGreaterThan(1)
    expect(thinkingText(events)).toBe(blocks.join(''))
    expect(events.filter((e) => e.type === 'thinking').length).toBeGreaterThan(blocks.length)
  })

  it('places thinking before the text and tool calls it led to', () => {
    const order = shape(events)
    expect(order[0]).toBe('thinking')
    expect(order.filter((k) => k === 'thinking').length).toBeGreaterThan(1)
    expect(order[order.length - 1]).toBe('text')
  })

  it('emits nothing for empty thinking (the default display) or redacted thinking', () => {
    const quiet = createStreamState()
    const stream = [
      { type: 'stream_event', event: { type: 'message_start', message: {} } },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: '', signature: '' },
        },
      },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '', estimated_tokens: 50 },
        },
      },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', thinking: '', signature: 'sig' },
            { type: 'redacted_thinking', data: 'opaque' },
          ],
        },
      },
    ]
    const out = stream.flatMap((line) => parseNdjsonLine(JSON.stringify(line), quiet))
    expect(out.filter((e) => e.type === 'thinking')).toEqual([])
  })

  it('emits a complete thinking block that was not streamed', () => {
    const fresh = createStreamState()
    const line = JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'thinking', thinking: 'Check the book first.' }] },
    })
    expect(parseNdjsonLine(line, fresh)).toEqual([
      { type: 'thinking', text: 'Check the book first.' },
    ])
  })
})

describe('Grok thinking (ACP agent_thought_chunk, recorded)', () => {
  const lines = fixtureLines('grok-thinking.ndjson')
  const normalizer = createAcpUpdateNormalizer()
  const events = lines.flatMap((line) => {
    const msg: unknown = JSON.parse(line)
    if (typeof msg !== 'object' || msg === null || !('method' in msg) || !('params' in msg)) {
      return []
    }
    return typeof msg.method === 'string'
      ? normalizer.handleNotification(msg.method, msg.params)
      : []
  })

  it('maps every thought chunk, in order, once', () => {
    const chunks = lines.flatMap((line) => {
      const update = JSON.parse(line).params.update
      return update.sessionUpdate === 'agent_thought_chunk' && update.content.text
        ? [update.content.text as string]
        : []
    })
    expect(chunks.length).toBeGreaterThan(10)
    expect(
      events.filter((e) => e.type === 'thinking').map((e) => e.type === 'thinking' && e.text),
    ).toEqual(chunks)
  })

  it('interleaves thinking with tool calls and ends on text', () => {
    const order = shape(events)
    expect(order[0]).toBe('thinking')
    expect(order).toContain('tool_call')
    expect(order.filter((k) => k === 'thinking').length).toBeGreaterThan(2)
    expect(order[order.length - 1]).toBe('text')
  })
})

/** Codex isn't installed here, so these follow the app-server protocol, not a recording. */
describe('Codex reasoning summaries (protocol shape, not recorded)', () => {
  it('maps summary deltas, splitting summary parts into paragraphs', () => {
    const state = createCodexReasoningState()
    const delta = (summaryIndex: number, text: string) =>
      codexReasoningEvents(
        'item/reasoning/summaryTextDelta',
        { itemId: 'r1', summaryIndex, delta: text },
        state,
      )
    expect([...delta(0, 'Look up '), ...delta(0, 'statx.'), ...delta(1, 'Then read it.')]).toEqual([
      { type: 'thinking', text: 'Look up ' },
      { type: 'thinking', text: 'statx.' },
      { type: 'thinking', text: '\n\nThen read it.' },
    ])
    // The completed item repeats what streamed; nothing is emitted twice.
    expect(
      codexReasoningEvents(
        'item/completed',
        { item: { type: 'reasoning', id: 'r1', summary: ['Look up statx.', 'Then read it.'] } },
        state,
      ),
    ).toEqual([])
  })

  it('emits a completed reasoning item that never streamed, and nothing for an empty one', () => {
    const state = createCodexReasoningState()
    expect(
      codexReasoningEvents(
        'item/completed',
        { item: { type: 'reasoning', id: 'r2', summary: ['One.', 'Two.'] } },
        state,
      ),
    ).toEqual([{ type: 'thinking', text: 'One.\n\nTwo.' }])
    expect(
      codexReasoningEvents(
        'item/completed',
        { item: { type: 'reasoning', id: 'r3', summary: [] } },
        state,
      ),
    ).toEqual([])
    expect(codexReasoningEvents('item/agentMessage/delta', { delta: 'x' }, state)).toEqual([])
  })
})
