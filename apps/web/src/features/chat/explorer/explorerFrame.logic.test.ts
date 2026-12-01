import type { ChatEvent } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import {
  agentBody,
  clampHeight,
  explorerCalls,
  explorerCsp,
  kitImportMap,
  parseFrameMessage,
  readTokens,
  scriptJson,
  wrap,
} from './explorerFrame.logic.ts'

const ORIGIN = 'https://box.tail1.ts.net'
const ctx = {
  origin: ORIGIN,
  scheme: 'dark' as const,
  tokens: { '--ink': '#e4e6ea', '--primary': '#a3a5ff' },
  state: { angle: 30 },
}

describe('wrap', () => {
  it('puts the CSP, import map and bootstrap before the agent HTML', () => {
    const { doc } = wrap('<p>hello</p><script>alert(1)</script>', ctx)
    const csp = doc.indexOf('Content-Security-Policy')
    const importMap = doc.indexOf('type="importmap"')
    const boot = doc.indexOf('window.corvus =')
    const agent = doc.indexOf('<p>hello</p>')
    expect(csp).toBeGreaterThan(0)
    expect(csp).toBeLessThan(importMap)
    expect(importMap).toBeLessThan(boot)
    expect(boot).toBeLessThan(agent)
  })

  it('reports the line the agent HTML starts on', () => {
    const html = 'line one\nline two\nline three'
    const { doc, agentLine } = wrap(html, ctx)
    const lines = doc.split('\n')
    expect(lines[agentLine - 1]).toBe('line one')
    expect(lines[agentLine + 1]).toBe('line three')
  })

  it('keeps a full document on its own lines and drops its wrapper tags', () => {
    const html =
      '<!DOCTYPE html>\n<html>\n<head><style>p{}</style></head>\n<body class="x">\n<p>hi</p>\n</body></html>'
    const { doc, agentLine } = wrap(html, ctx)
    const lines = doc.split('\n')
    expect(lines[agentLine - 1 + 2]).toBe('<style>p{}</style>')
    expect(lines[agentLine - 1 + 4]).toBe('<p>hi</p>')
    expect(doc.match(/<html/g)).toHaveLength(1)
    expect(doc.match(/<body/g)).toHaveLength(1)
  })

  it('drops a CSP meta from the agent so it cannot add its own policy noise', () => {
    expect(agentBody('<meta http-equiv="Content-Security-Policy" content="x"><p>a</p>')).toBe(
      '<p>a</p>',
    )
  })

  it('inlines tokens, scheme and state safely', () => {
    const { doc } = wrap('', {
      ...ctx,
      tokens: { '--ink': 'red;}</style><script>x</script>' },
      state: { s: '</script><script>alert(1)</script>' },
    })
    expect(doc).toContain('data-theme="dark"')
    expect(doc).not.toContain('</style><script>x')
    expect(doc).not.toContain('</script><script>alert(1)')
  })
})

describe('policy', () => {
  it('allows only the kit and no network', () => {
    const csp = explorerCsp(ORIGIN)
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain(`script-src ${ORIGIN}/kit/ 'unsafe-inline'`)
    expect(csp).toContain("connect-src 'none'")
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toContain('*')
  })

  it('maps the kit specifiers to the versioned kit path', () => {
    expect(kitImportMap(ORIGIN).imports).toEqual({
      three: `${ORIGIN}/kit/v1/three.js`,
      'three/addons/': `${ORIGIN}/kit/v1/three-addons/`,
      d3: `${ORIGIN}/kit/v1/d3.js`,
      '@observablehq/plot': `${ORIGIN}/kit/v1/plot.js`,
    })
  })

  it('escapes JSON for inline scripts', () => {
    expect(scriptJson('</script>')).toBe('"\\u003c/script\\u003e"')
  })
})

describe('readTokens', () => {
  it('keeps the tokens that have a value', () => {
    const values: Record<string, string> = { '--ink': ' #111 ', '--primary': '#55f' }
    const tokens = readTokens((name) => values[name] ?? '')
    expect(tokens).toEqual({ '--ink': '#111', '--primary': '#55f' })
  })
})

describe('parseFrameMessage', () => {
  it('reads the bridge messages', () => {
    expect(
      parseFrameMessage({
        jsonrpc: '2.0',
        method: 'ui/notifications/size-changed',
        params: { height: 412 },
      }),
    ).toEqual({ method: 'size', height: 412 })
    expect(
      parseFrameMessage({
        jsonrpc: '2.0',
        method: 'corvus/ready',
        params: { status: 'errors', errors: [{ kind: 'error', message: 'boom', line: 4 }, 7] },
      }),
    ).toEqual({
      method: 'ready',
      status: 'errors',
      errors: [{ kind: 'error', message: 'boom', line: 4 }],
    })
    expect(
      parseFrameMessage({ jsonrpc: '2.0', method: 'corvus/state', params: { state: { a: 1 } } }),
    ).toEqual({ method: 'state', state: { a: 1 } })
  })

  it('ignores anything else', () => {
    expect(parseFrameMessage('hi')).toBeNull()
    expect(parseFrameMessage({ method: 'corvus/state', params: { state: 1 } })).toBeNull()
    expect(parseFrameMessage({ jsonrpc: '2.0', method: 'tools/call', params: {} })).toBeNull()
    expect(
      parseFrameMessage({ jsonrpc: '2.0', method: 'corvus/ready', params: { status: 'great' } }),
    ).toBeNull()
    expect(
      parseFrameMessage({
        jsonrpc: '2.0',
        method: 'ui/notifications/size-changed',
        params: { height: Number.POSITIVE_INFINITY },
      }),
    ).toBeNull()
  })
})

describe('clampHeight', () => {
  it('keeps the height between 160px and min(80vh, 900px)', () => {
    expect(clampHeight(40, 800)).toBe(160)
    expect(clampHeight(500, 800)).toBe(500)
    expect(clampHeight(5000, 800)).toBe(640)
    expect(clampHeight(5000, 2000)).toBe(900)
  })
})

describe('explorerCalls', () => {
  const id = '0f5e2a7c-1111-4222-8333-444455556666'
  const call = (callId: string, html = '<p>x</p>'): ChatEvent => ({
    type: 'tool_call',
    id: callId,
    name: 'render_explorer',
    input: { title: 'Seek time', caption: 'Drag it.', html },
  })

  it('pairs calls with their results', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 's', name: 'search', input: { query: 'seek' } },
      call('a'),
      {
        type: 'tool_result',
        id: 'a',
        output: `Explorer "Seek time" (id ${id}) rendered with errors`,
        isError: true,
      },
      call('b'),
    ]
    expect(explorerCalls(events)).toEqual([
      {
        toolCallId: 'a',
        title: 'Seek time',
        caption: 'Drag it.',
        html: '<p>x</p>',
        explorerId: id,
        status: 'failed',
      },
      {
        toolCallId: 'b',
        title: 'Seek time',
        caption: 'Drag it.',
        html: '<p>x</p>',
        explorerId: null,
        status: 'pending',
      },
    ])
  })

  it('accepts the prefixed tool name and skips calls without html', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 'a', name: 'mcp__corvus__render_explorer', input: { html: '<b/>' } },
      { type: 'tool_call', id: 'b', name: 'render_explorer', input: { title: 'no html' } },
      {
        type: 'tool_result',
        id: 'a',
        output: `Rendered "Explorer" (id ${id}). No errors.`,
        isError: false,
      },
    ]
    const calls = explorerCalls(events)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.status).toBe('ok')
    expect(calls[0]?.explorerId).toBe(id)
  })
})
