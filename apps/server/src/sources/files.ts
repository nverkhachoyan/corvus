import { open, readFile, stat } from 'node:fs/promises'
import { isProbablyBinary, resolveInside } from './paths.ts'
import type { Entry, LineRange, SourceConfig } from './types.ts'

export const DEFAULT_MAX_FILE_BYTES = 512 * 1024

const BINARY_PROBE_BYTES = 8000

export function maxBytesFor(config: SourceConfig): number {
  return config.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
}

export function comparePaths(a: Entry, b: Entry): number {
  if (a.path < b.path) return -1
  if (a.path > b.path) return 1
  return 0
}

export async function isBinaryFile(fullPath: string, size: number): Promise<boolean> {
  if (size === 0) {
    return false
  }
  const probeSize = Math.min(size, BINARY_PROBE_BYTES)
  const buf = Buffer.allocUnsafe(probeSize)
  const fh = await open(fullPath, 'r')
  try {
    const { bytesRead } = await fh.read(buf, 0, probeSize, 0)
    return isProbablyBinary(buf.subarray(0, bytesRead))
  } finally {
    await fh.close()
  }
}

function sliceLines(text: string, range: LineRange): string {
  if (
    !Number.isSafeInteger(range.start) ||
    !Number.isSafeInteger(range.end) ||
    range.start < 1 ||
    range.end < range.start
  ) {
    throw new Error(`Invalid line range: ${range.start}-${range.end}`)
  }

  if (text.length === 0) {
    throw new Error(`Line range start ${range.start} is beyond end of empty file`)
  }

  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  if (range.start > lines.length) {
    throw new Error(`Line range start ${range.start} is beyond end of file (${lines.length} lines)`)
  }

  const end = Math.min(range.end, lines.length)
  return lines.slice(range.start - 1, end).join('\n')
}

export async function readSourceFile(
  root: string,
  relPath: string,
  maxFileBytes: number,
  range?: LineRange,
): Promise<string> {
  const fullPath = await resolveInside(root, relPath)
  const info = await stat(fullPath)
  if (!info.isFile()) {
    throw new Error(`Path is not a regular file: ${relPath}`)
  }
  if (info.size > maxFileBytes) {
    throw new Error(`File exceeds maxFileBytes (${info.size} > ${maxFileBytes}): ${relPath}`)
  }

  const buf = await readFile(fullPath)
  if (buf.byteLength > maxFileBytes) {
    throw new Error(`File exceeds maxFileBytes (${buf.byteLength} > ${maxFileBytes}): ${relPath}`)
  }
  if (isProbablyBinary(buf)) {
    throw new Error(`Refusing to read binary file: ${relPath}`)
  }

  const text = buf.toString('utf8')
  if (!range) {
    return text
  }
  return sliceLines(text, range)
}

export function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}
