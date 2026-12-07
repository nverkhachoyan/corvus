import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { parseByteRange, serveFileWithRange } from './range.ts'

describe('parseByteRange', () => {
  it('parses valid explicit byte ranges and clamps end to file size', () => {
    expect(parseByteRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
    expect(parseByteRange('bytes=0-0', 100)).toEqual({ start: 0, end: 0 })
    expect(parseByteRange('bytes=99-99', 100)).toEqual({ start: 99, end: 99 })
    expect(parseByteRange('bytes=90-999', 100)).toEqual({ start: 90, end: 99 })
    expect(parseByteRange('  BYTES= 5-15 ', 100)).toEqual({ start: 5, end: 15 })
  })

  it('parses suffix byte ranges and clamps start to zero', () => {
    expect(parseByteRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseByteRange('bytes=-1', 100)).toEqual({ start: 99, end: 99 })
    expect(parseByteRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 })
    expect(parseByteRange('bytes=-0', 100)).toBe('unsatisfiable')
  })

  it('parses open-ended byte ranges', () => {
    expect(parseByteRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
    expect(parseByteRange('bytes=95-', 100)).toEqual({ start: 95, end: 99 })
    expect(parseByteRange('bytes=99-', 100)).toEqual({ start: 99, end: 99 })
    expect(parseByteRange('bytes=100-', 100)).toBe('unsatisfiable')
  })

  it('rejects unsatisfiable and malformed single byte ranges', () => {
    expect(parseByteRange('bytes=100-105', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=10-5', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=-', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=abc-def', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=0-abc', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=1-2-3', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=99999999999999999999-', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=-99999999999999999999', 100)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=0-99999999999999999999', 100)).toBe('unsatisfiable')
  })

  it('ignores multi-range and non-byte-unit headers', () => {
    expect(parseByteRange('bytes=0-1, 4-5', 100)).toBeNull()
    expect(parseByteRange('bytes=0-0,1-1', 100)).toBeNull()
    expect(parseByteRange('items=0-5', 100)).toBeNull()
    expect(parseByteRange('bytes=', 100)).toBeNull()
    expect(parseByteRange('', 100)).toBeNull()
  })

  it('handles empty files', () => {
    expect(parseByteRange('bytes=0-0', 0)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=0-', 0)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=-1', 0)).toBe('unsatisfiable')
    expect(parseByteRange('items=0-0', 0)).toBeNull()
    expect(parseByteRange('bytes=0-1, 2-3', 0)).toBeNull()
  })
})

describe('serveFileWithRange', () => {
  async function makeApp(content: string | Buffer, extraHeaders: Record<string, string> = {}) {
    const dir = await tempDir('corvus-range-')
    const filePath = join(dir, 'sample.bin')
    await writeFile(filePath, content)
    const app = new Hono()
    app.on(['GET', 'HEAD'], '/file', (c) =>
      serveFileWithRange(c, filePath, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'private, max-age=3600',
        ...extraHeaders,
      }),
    )
    return app
  }

  it('serves 200 full responses for GET and HEAD with headers', async () => {
    const payload = '0123456789ABCDEF'
    const app = await makeApp(payload, { 'Content-Disposition': 'attachment; filename="a.bin"' })

    const getRes = await app.request('/file')
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get('accept-ranges')).toBe('bytes')
    expect(getRes.headers.get('content-type')).toBe('application/octet-stream')
    expect(getRes.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(getRes.headers.get('content-disposition')).toBe('attachment; filename="a.bin"')
    expect(getRes.headers.get('content-length')).toBe(String(payload.length))
    expect(await getRes.text()).toBe(payload)

    const headRes = await app.request('/file', { method: 'HEAD' })
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('accept-ranges')).toBe('bytes')
    expect(headRes.headers.get('content-length')).toBe(String(payload.length))
    expect((await headRes.arrayBuffer()).byteLength).toBe(0)
  })

  it('serves 206 partial responses for explicit, suffix, open-ended, and HEAD range requests', async () => {
    const app = await makeApp('0123456789ABCDEF')

    const explicit = await app.request('/file', { headers: { Range: 'bytes=2-5' } })
    expect(explicit.status).toBe(206)
    expect(explicit.headers.get('accept-ranges')).toBe('bytes')
    expect(explicit.headers.get('content-range')).toBe('bytes 2-5/16')
    expect(explicit.headers.get('content-length')).toBe('4')
    expect(explicit.headers.get('content-type')).toBe('application/octet-stream')
    expect(await explicit.text()).toBe('2345')

    const suffix = await app.request('/file', { headers: { Range: 'bytes=-4' } })
    expect(suffix.status).toBe(206)
    expect(suffix.headers.get('content-range')).toBe('bytes 12-15/16')
    expect(suffix.headers.get('content-length')).toBe('4')
    expect(await suffix.text()).toBe('CDEF')

    const open = await app.request('/file', { headers: { Range: 'bytes=10-' } })
    expect(open.status).toBe(206)
    expect(open.headers.get('content-range')).toBe('bytes 10-15/16')
    expect(open.headers.get('content-length')).toBe('6')
    expect(await open.text()).toBe('ABCDEF')

    const headPartial = await app.request('/file', {
      method: 'HEAD',
      headers: { Range: 'bytes=0-3' },
    })
    expect(headPartial.status).toBe(206)
    expect(headPartial.headers.get('content-range')).toBe('bytes 0-3/16')
    expect(headPartial.headers.get('content-length')).toBe('4')
    expect((await headPartial.arrayBuffer()).byteLength).toBe(0)
  })

  it('returns 416 for unsatisfiable ranges and 200 when Range is ignored', async () => {
    const payload = '0123456789ABCDEF'
    const app = await makeApp(payload)

    const outOfBounds = await app.request('/file', { headers: { Range: 'bytes=100-200' } })
    expect(outOfBounds.status).toBe(416)
    expect(outOfBounds.headers.get('content-range')).toBe('bytes */16')
    expect(outOfBounds.headers.get('accept-ranges')).toBe('bytes')
    expect((await outOfBounds.arrayBuffer()).byteLength).toBe(0)

    const multi = await app.request('/file', { headers: { Range: 'bytes=0-1, 4-5' } })
    expect(multi.status).toBe(200)
    expect(multi.headers.get('content-length')).toBe(String(payload.length))
    expect(await multi.text()).toBe(payload)

    const nonByte = await app.request('/file', { headers: { Range: 'items=0-3' } })
    expect(nonByte.status).toBe(200)
    expect(await nonByte.text()).toBe(payload)
  })

  it('serves empty files with 200 and rejects byte ranges on empty files with 416', async () => {
    const app = await makeApp('')

    const full = await app.request('/file')
    expect(full.status).toBe(200)
    expect(full.headers.get('content-length')).toBe('0')
    expect((await full.arrayBuffer()).byteLength).toBe(0)

    const ranged = await app.request('/file', { headers: { Range: 'bytes=0-0' } })
    expect(ranged.status).toBe(416)
    expect(ranged.headers.get('content-range')).toBe('bytes */0')
  })
})
