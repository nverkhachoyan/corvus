/** HTTP byte-range parsing and file slice serving for PDFs and podcast audio. */
import { open, stat } from 'node:fs/promises'
import type { Context } from 'hono'

/**
 * Parse a single HTTP `Range: bytes=...` header against a file of `size` bytes.
 * Returns `{ start, end }` (inclusive) for a valid satisfiable range, `'unsatisfiable'` for a
 * malformed or out-of-bounds single byte range (HTTP 416), or `null` when the header should be
 * ignored (non-byte unit or multi-range).
 */
export function parseByteRange(
  header: string,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(.+)$/i.exec(header.trim())
  if (!match?.[1]) return null
  const spec = match[1].trim()
  if (spec.includes(',')) return null
  if (size <= 0) return 'unsatisfiable'
  const parts = /^(\d*)-(\d*)$/.exec(spec)
  if (!parts) return 'unsatisfiable'
  const [, startStr, endStr] = parts
  if (!startStr && !endStr) return 'unsatisfiable'
  if (!startStr && endStr) {
    const suffix = Number(endStr)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'unsatisfiable'
    const start = Math.max(0, size - suffix)
    return { start, end: size - 1 }
  }
  const start = Number(startStr)
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return 'unsatisfiable'
  if (!endStr) return { start, end: size - 1 }
  const rawEnd = Number(endStr)
  if (!Number.isSafeInteger(rawEnd) || rawEnd < start) return 'unsatisfiable'
  return { start, end: Math.min(rawEnd, size - 1) }
}

async function readRangeSlice(filePath: string, start: number, end: number): Promise<Uint8Array> {
  const length = end - start + 1
  const fh = await open(filePath, 'r')
  try {
    const buf = Buffer.alloc(length)
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await fh.read(buf, offset, length - offset, start + offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    return new Uint8Array(buf.subarray(0, offset))
  } finally {
    await fh.close()
  }
}

export async function serveFileWithRange(
  c: Context,
  filePath: string,
  extraHeaders: Record<string, string>,
): Promise<Response> {
  const info = await stat(filePath)
  const size = info.size
  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    ...extraHeaders,
  }
  const rangeHeader = c.req.header('range')
  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, size)
    if (parsed === 'unsatisfiable') {
      return c.body(null, 416, {
        'Content-Range': `bytes */${size}`,
        'Accept-Ranges': 'bytes',
      })
    }
    if (parsed) {
      const { start, end } = parsed
      const length = end - start + 1
      const headers = {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(length),
      }
      if (c.req.method === 'HEAD') return c.body(null, 206, headers)
      const slice = await readRangeSlice(filePath, start, end)
      return c.body(new Uint8Array(slice), 206, headers)
    }
  }
  const headers = { ...baseHeaders, 'Content-Length': String(size) }
  if (c.req.method === 'HEAD') return c.body(null, 200, headers)
  const all = await readRangeSlice(filePath, 0, Math.max(0, size - 1))
  return c.body(new Uint8Array(all), 200, headers)
}
