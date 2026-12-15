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
