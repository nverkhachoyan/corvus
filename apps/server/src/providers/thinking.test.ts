import { readFileSync } from 'node:fs'
import { createAcpUpdateNormalizer } from '@corvus/provider-acp/normalizer'
import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'

function fixtureLines(name: string): string[] {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
}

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
