import { describe, expect, it } from 'vitest'
import { createSseParser, parseSseChunks, type SseMessage } from './sse.ts'

describe('SSE parser', () => {
  it('parses multiple events in a single chunk', () => {
    const messages = parseSseChunks([
      'data: {"type":"event","event":{"type":"text","text":"hi"}}\n\n' +
        'data: {"type":"event","event":{"type":"text","text":" there"}}\n\n',
    ])

    expect(messages).toEqual([
      { event: 'message', data: '{"type":"event","event":{"type":"text","text":"hi"}}' },
      { event: 'message', data: '{"type":"event","event":{"type":"text","text":" there"}}' },
    ])
  })

  it('handles arbitrary chunk splits across fields, values, and delimiters', () => {
    const raw = 'event: turn\nid: 42\ndata: line one\ndata: line two\n\ndata: {"ok":true}\n\n'
    const chunks: string[] = []
    for (let i = 0; i < raw.length; i += 3) {
      chunks.push(raw.slice(i, i + 3))
    }

    const messages = parseSseChunks(chunks)
    expect(messages).toEqual([
      { event: 'turn', id: '42', data: 'line one\nline two' },
      { event: 'message', id: '42', data: '{"ok":true}' },
    ])
  })

  it('handles CRLF and CR line endings including split CRLF across chunks', () => {
    const messages = parseSseChunks([
      'data: first\r',
      '\ndata: second\r',
      '\n\r',
      '\ndata: third\r\rdata: fourth\n\n',
    ])

    expect(messages).toEqual([
      { event: 'message', data: 'first\nsecond' },
      { event: 'message', data: 'third' },
      { event: 'message', data: 'fourth' },
    ])
  })

  it('ignores comments and blank lines without data', () => {
    const messages = parseSseChunks([
      ': keep-alive\n\n: another comment\ndata: payload\n: mid-event comment\ndata: part2\n\n\n',
    ])

    expect(messages).toEqual([{ event: 'message', data: 'payload\npart2' }])
  })

  it('strips at most one leading space after colon and handles empty data lines', () => {
    const messages = parseSseChunks(['data:  two spaces\ndata:\ndata\n\n'])
    expect(messages).toEqual([{ event: 'message', data: ' two spaces\n\n' }])
  })

  it('does not dispatch incomplete trailing events without terminating blank line', () => {
    const received: SseMessage[] = []
    const parser = createSseParser((m) => received.push(m))
    parser.feed('data: complete\n\ndata: truncated')
    parser.end()

    expect(received).toEqual([{ event: 'message', data: 'complete' }])
  })
})
