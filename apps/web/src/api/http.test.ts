import type { TurnStreamEvent } from '@corvus/shared/chat'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachTurn,
  createNotebook,
  deleteNotebook,
  HttpError,
  listNotebooks,
  streamTurn,
  UNREACHABLE,
  uploadCover,
} from './client.ts'

function streamFromChunks(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

describe('api transport', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('normalizes fetch TypeError into HttpError(0, UNREACHABLE)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(listNotebooks()).rejects.toMatchObject({
      name: 'HttpError',
      status: 0,
      message: UNREACHABLE,
    })
  })

  it('passes non-TypeError rejections like AbortError through unchanged', async () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError))

    await expect(listNotebooks()).rejects.toBe(abortError)
  })

  it.each([502, 503, 504])('normalizes %i gateway status into UNREACHABLE', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad Gateway', { status })))

    await expect(listNotebooks()).rejects.toMatchObject({
      name: 'HttpError',
      status,
      message: UNREACHABLE,
    })
  })

  it('extracts JSON error bodies and falls back on malformed or empty JSON errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Notebook not found' }), {
          status: 404,
          statusText: 'Not Found',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('{not-json', {
          status: 500,
          statusText: 'Internal Error',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: '' }), {
          status: 400,
          statusText: '',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(listNotebooks()).rejects.toMatchObject({
      status: 404,
      message: 'Notebook not found',
    })
    await expect(listNotebooks()).rejects.toMatchObject({
      status: 500,
      message: '500 Internal Error',
    })
    await expect(listNotebooks()).rejects.toMatchObject({
      status: 400,
      message: '400 Request failed',
    })
  })

  it('uses trimmed short text error bodies and falls back for long or empty text bodies', async () => {
    const longBody = 'x'.repeat(300)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('  Quota exceeded  \n', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Content-Type': 'text/plain' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(longBody, {
          status: 500,
          statusText: 'Server Error',
          headers: { 'Content-Type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('   ', {
          status: 418,
          statusText: '',
          headers: { 'Content-Type': 'text/plain' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(listNotebooks()).rejects.toMatchObject({
      status: 429,
      message: 'Quota exceeded',
    })
    await expect(listNotebooks()).rejects.toMatchObject({
      status: 500,
      message: '500 Server Error',
    })
    await expect(listNotebooks()).rejects.toMatchObject({
      status: 418,
      message: '418 Request failed',
    })
  })

  it('sets Content-Type only when a body is present and allows callers to override it', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'nb-1', name: 'OS' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'nb-1', name: 'OS' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await listNotebooks()
    await createNotebook({ name: 'OS' })
    await uploadCover('nb/1', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }))

    const [, getInit] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(getInit.headers).toEqual({ Accept: 'application/json' })

    const [, postInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(postInit.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
    })

    const [coverUrl, coverInit] = fetchMock.mock.calls[2] as [string, RequestInit]
    expect(coverUrl).toBe('/api/notebooks/nb%2F1/cover')
    expect(coverInit.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'image/png',
    })
  })

  it('handles requestVoid success and non-OK responses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Cannot delete default' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(deleteNotebook('nb-1')).resolves.toBeUndefined()
    await expect(deleteNotebook('default')).rejects.toEqual(
      new HttpError(400, 'Cannot delete default'),
    )
  })
})

describe('readTurnStream via streamTurn and attachTurn', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reassembles events split across chunks and inside a multi-byte UTF-8 character', async () => {
    const encoder = new TextEncoder()
    const payload = encoder.encode(
      `data: ${JSON.stringify({ type: 'delta', text: 'hello — 🚀' })}\n\n` +
        `data: ${JSON.stringify({ type: 'done', status: 'completed' })}\n\n`,
    )
    // Split right in the middle of the 4-byte emoji (🚀) sequence.
    const emojiStart = payload.indexOf(0xf0)
    expect(emojiStart).toBeGreaterThan(0)
    const chunks = [
      payload.slice(0, 12),
      payload.slice(12, emojiStart + 2),
      payload.slice(emojiStart + 2),
    ]

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(streamFromChunks(chunks), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
    )

    const received: TurnStreamEvent[] = []
    await streamTurn('t/1', { text: 'hi' }, (e) => received.push(e))

    expect(received).toEqual([
      { type: 'delta', text: 'hello — 🚀' },
      { type: 'done', status: 'completed' },
    ])
  })

  it('skips malformed JSON and empty data frames, and ignores an unterminated trailing event', async () => {
    const encoder = new TextEncoder()
    const stream = streamFromChunks([
      encoder.encode('data:   \n\n'),
      encoder.encode('data: {broken json}\n\n'),
      encoder.encode(`data: ${JSON.stringify({ type: 'delta', text: 'kept' })}\n\n`),
      encoder.encode(`data: ${JSON.stringify({ type: 'done', status: 'completed' })}`),
    ])

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
    )

    const received: TurnStreamEvent[] = []
    await attachTurn('t-2', (e) => received.push(e))

    expect(received).toEqual([{ type: 'delta', text: 'kept' }])
  })

  it('throws when the stream response has no body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })))

    await expect(attachTurn('t-3', () => {})).rejects.toThrow('Server returned an empty stream')
  })

  it('throws HttpError on non-OK stream responses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Turn not running' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('Down', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(attachTurn('t-4', () => {})).rejects.toMatchObject({
      name: 'HttpError',
      status: 404,
      message: 'Turn not running',
    })
    await expect(streamTurn('t-4', { text: 'hi' }, () => {})).rejects.toMatchObject({
      name: 'HttpError',
      status: 503,
      message: UNREACHABLE,
    })
  })
})
