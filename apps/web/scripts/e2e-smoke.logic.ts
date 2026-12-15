export type Problem = { kind: string; detail: string }

export function problemFromConsole(type: string, text: string): Problem | null {
  if (type === 'error') return { kind: 'console error', detail: text }
  if (type === 'warning') return { kind: 'console warning', detail: text }
  return null
}

// Any request to the app's own server that fails, from an API call to a missing chunk.
export function problemFromResponse(base: string, url: string, status: number): Problem | null {
  if (!url.startsWith(`${base}/`) && url !== base) return null
  if (status !== 0 && status < 400) return null
  const path = url.slice(base.length) || '/'
  return {
    kind: 'failed request',
    detail: status === 0 ? `${path} (no response)` : `${status} ${path}`,
  }
}

// A reload or navigation cancels requests still in flight, like the status poll; each engine
// names that cancel its own way.
const ABORTED = ['ERR_ABORTED', 'NS_BINDING_ABORTED', 'cancelled']

export function problemFromRequestFailure(
  base: string,
  url: string,
  errorText: string | undefined,
): Problem | null {
  if (errorText !== undefined && ABORTED.some((name) => errorText.includes(name))) return null
  const problem = problemFromResponse(base, url, 0)
  return problem && errorText ? { ...problem, detail: `${problem.detail}: ${errorText}` } : problem
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// What the server holds for a chat whose last answer was stopped: no running turn, and that
// answer stored with its partial text and an interrupted end. Null when all of that holds.
export function stoppedAnswerProblem(detail: unknown, partial: string): string | null {
  if (!isRecord(detail) || !isRecord(detail.thread) || !Array.isArray(detail.messages)) {
    return `The chat came back in an unexpected shape: ${JSON.stringify(detail)}`
  }
  if (detail.thread.running !== false) return 'The server still lists a running turn'
  const last: unknown = detail.messages.at(-1)
  if (!isRecord(last) || last.role !== 'assistant') {
    return 'The stopped answer was not stored as the chat’s last message'
  }
  if (typeof last.content !== 'string' || !last.content.includes(partial)) {
    return `The stored answer lost its partial text: ${JSON.stringify(last.content)}`
  }
  const events = Array.isArray(last.events) ? last.events : []
  const done: unknown = events.findLast((e: unknown) => isRecord(e) && e.type === 'done')
  if (!isRecord(done) || done.status !== 'interrupted') {
    return `The stored answer did not end as stopped: ${JSON.stringify(done ?? null)}`
  }
  return null
}
