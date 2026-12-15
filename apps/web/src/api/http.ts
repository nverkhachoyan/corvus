import { createSseParser } from '@corvus/client/sse'
import type { TurnStreamEvent } from '@corvus/shared/chat'
import type { ApiError } from '@corvus/shared/common'

export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export const UNREACHABLE = "Can't reach the Corvus server."

// Normalize browser network TypeErrors and dev-proxy 502-504s to UNREACHABLE.
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (err: unknown) {
    if (err instanceof TypeError) throw new HttpError(0, UNREACHABLE)
    throw err
  }
  if (response.status >= 502 && response.status <= 504) {
    throw new HttpError(response.status, UNREACHABLE)
  }
  return response
}

async function readErrorMessage(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      const parsed: unknown = await response.json()
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'error' in parsed &&
        typeof (parsed as ApiError).error === 'string' &&
        (parsed as ApiError).error.length > 0
      ) {
        return (parsed as ApiError).error
      }
    } catch {
      // Fall through to status text.
    }
  } else {
    try {
      const text = (await response.text()).trim()
      if (text.length > 0 && text.length < 300) {
        return text
      }
    } catch {
      // Fall through to status text.
    }
  }
  return `${response.status} ${response.statusText || 'Request failed'}`
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }
  return (await response.json()) as T
}

export async function requestText(url: string, init?: RequestInit): Promise<string> {
  const response = await apiFetch(url, init)
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }
  return response.text()
}

export async function requestVoid(url: string, init?: RequestInit): Promise<void> {
  const response = await apiFetch(url, init)
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }
}

export function inNotebook(notebookId: string, path: string): string {
  return `/api/notebooks/${encodeURIComponent(notebookId)}${path}`
}

export async function readTurnStream(
  response: Response,
  onEvent: (event: TurnStreamEvent) => void,
): Promise<void> {
  if (!response.ok) {
    throw new HttpError(response.status, await readErrorMessage(response))
  }

  if (!response.body) {
    throw new Error('Server returned an empty stream')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = createSseParser((message) => {
    if (message.data.trim().length === 0) return
    let parsed: TurnStreamEvent
    try {
      parsed = JSON.parse(message.data) as TurnStreamEvent
    } catch {
      return
    }
    onEvent(parsed)
  })

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        parser.feed(decoder.decode(value, { stream: true }))
      }
    }
    const tail = decoder.decode()
    if (tail.length > 0) {
      parser.feed(tail)
    }
    parser.end()
  } finally {
    reader.releaseLock()
  }
}
