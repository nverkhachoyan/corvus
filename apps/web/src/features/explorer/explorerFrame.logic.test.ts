import { readFileSync } from 'node:fs'
import type { ChatEvent } from '@corvus/shared/chat'
import { kitImportMap, MAX_FRAME_HEIGHT } from '@corvus/shared/kit'
import { describe, expect, it } from 'vitest'
import {
  agentBody,
  clearMounting,
  explorerCalls,
  explorerCsp,
  fixRequest,
  frameHeight,
  hostContextMessage,
  markMounting,
  parseFrameMessage,
  readMarkers,
  readTokens,
  scriptJson,
  splitAnswer,
  TOKEN_NAMES,
  tooTallError,
  wrap,
} from './explorerFrame.logic.ts'

describe('TOKEN_NAMES', () => {
  it('names only tokens that every theme in tokens.css defines', () => {
    const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8')
    const themes = [
      /:root \{([^}]*)\}/,
      /:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/,
      /:root\[data-theme="dark"\] \{([^}]*)\}/,
    ].map((re) => re.exec(css)?.[1] ?? '')
    for (const name of TOKEN_NAMES.filter((n) => n.startsWith('--cat-'))) {
      for (const block of themes) expect(block).toContain(`${name}:`)
    }
    for (const name of TOKEN_NAMES) expect(themes[0]).toContain(`${name}:`)
  })
})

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

  it('keeps the frame from scrolling, before any agent CSS', () => {
    const { doc } = wrap('<style>html{overflow:auto}</style>', ctx)
    const rule = doc.indexOf('html{overflow:hidden!important}')
    expect(rule).toBeGreaterThan(0)
    expect(rule).toBeLessThan(doc.indexOf('html{overflow:auto}'))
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
    expect(kitImportMap(ORIGIN, 'v1').imports).toEqual({
      three: `${ORIGIN}/kit/v1/three.js`,
      'three/addons/': `${ORIGIN}/kit/v1/three-addons/`,
      d3: `${ORIGIN}/kit/v1/d3.js`,
      '@observablehq/plot': `${ORIGIN}/kit/v1/plot.js`,
      katex: `${ORIGIN}/kit/v1/katex.js`,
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
    expect(parseFrameMessage({ jsonrpc: '2.0', method: 'corvus/context-lost' })).toEqual({
      method: 'contextLost',
    })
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

describe('frameHeight', () => {
  it('is the content height, rounded up, up to the cap', () => {
    expect(frameHeight(40)).toBe(40)
    expect(frameHeight(500.2)).toBe(501)
    expect(frameHeight(1999)).toBe(1999)
    expect(frameHeight(5000)).toBe(MAX_FRAME_HEIGHT)
    expect(frameHeight(-3)).toBe(0)
  })

  it('tells the agent how tall it was and what to do', () => {
    expect(tooTallError(2400.5)).toEqual({
      kind: 'size',
      message: expect.stringContaining('2401px tall and Corvus shows at most 2000px'),
    })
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
        cites: [],
        replaces: null,
        at: null,
        seq: 1,
        status: 'failed',
      },
      {
        toolCallId: 'b',
        title: 'Seek time',
        caption: 'Drag it.',
        html: '<p>x</p>',
        explorerId: null,
        cites: [],
        replaces: null,
        at: null,
        seq: 3,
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

describe('wrap kit version', () => {
  it('loads the kit version the explorer was written against, with its stylesheets', () => {
    const { doc } = wrap('<p>x</p>', { ...ctx, kitVersion: 'v7' })
    expect(doc).toContain(`${ORIGIN}/kit/v7/three.js`)
    expect(doc).toContain(`href="${ORIGIN}/kit/v7/corvus.css"`)
    expect(doc).toContain(`href="${ORIGIN}/kit/v7/katex/katex.min.css"`)
  })
})

describe('bridge additions', () => {
  it('reads corvus.ask and builds the theme message', () => {
    expect(
      parseFrameMessage({ jsonrpc: '2.0', method: 'ui/message', params: { text: 'Why 45°?' } }),
    ).toEqual({
      method: 'ask',
      text: 'Why 45°?',
    })
    expect(
      parseFrameMessage({ jsonrpc: '2.0', method: 'ui/message', params: { text: '  ' } }),
    ).toBeNull()
    expect(hostContextMessage('dark', { '--ink': '#fff' })).toEqual({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { theme: 'dark', styles: { variables: { '--ink': '#fff' } } },
    })
  })
})

describe('explorer placement', () => {
  const id1 = '11111111-1111-4111-8111-111111111111'
  const id2 = '22222222-2222-4222-8222-222222222222'
  const call = (
    callId: string,
    at: number | undefined,
    input: Record<string, unknown> = {},
  ): ChatEvent => ({
    type: 'tool_call',
    id: callId,
    name: 'render_explorer',
    input: { title: callId, caption: '', html: '<p/>', ...input },
    ...(at === undefined ? {} : { at }),
  })
  const result = (callId: string, id: string, isError = false): ChatEvent => ({
    type: 'tool_result',
    id: callId,
    output: `Rendered "x" (id ${id}).`,
    isError,
  })

  it('splits the text where each explorer was called', () => {
    const text = 'Here it is.Drag the slider.'
    const calls = explorerCalls([call('a', 11), result('a', id1)])
    const parts = splitAnswer(text, calls)
    expect(
      parts.map((p) =>
        p.kind === 'text'
          ? p.text
          : p.kind === 'explorer'
            ? `[${p.call.toolCallId}]`
            : `{${p.segment.key}}`,
      ),
    ).toEqual(['Here it is.', '[a]', 'Drag the slider.'])
  })

  it('puts explorers without an offset after the text, in call order', () => {
    const calls = explorerCalls([call('a', undefined), call('b', 0)])
    const parts = splitAnswer('Text.', calls)
    expect(
      parts.map((p) =>
        p.kind === 'text'
          ? p.text
          : p.kind === 'explorer'
            ? `[${p.call.toolCallId}]`
            : `{${p.segment.key}}`,
      ),
    ).toEqual(['[b]', 'Text.', '[a]'])
  })

  it('places thinking at its offset, in turn order against explorers there', () => {
    const text = 'Here it is.Done.'
    const calls = explorerCalls([call('a', 11), result('a', id1)])
    const thinking = [
      { key: 'start', at: 0, seq: -1 },
      { key: 'before', at: 11, seq: -1 },
      { key: 'after', at: 11, seq: 5 },
      { key: 'old', at: null, seq: -2 },
    ]
    const parts = splitAnswer(text, calls, thinking)
    expect(
      parts.map((p) =>
        p.kind === 'text'
          ? p.text
          : p.kind === 'explorer'
            ? `[${p.call.toolCallId}]`
            : `{${p.segment.key}}`,
      ),
    ).toEqual(['{old}', '{start}', 'Here it is.', '{before}', '[a]', '{after}', 'Done.'])
  })

  it('marks an explorer replaced when a later one names it', () => {
    const calls = explorerCalls([
      call('a', 0),
      result('a', id1, true),
      call('b', 0, { replaces: id1, cites: ['book:a.md#L1-2', 3] }),
      result('b', id2),
    ])
    expect(calls.map((c) => c.status)).toEqual(['replaced', 'ok'])
    expect(calls[1]?.cites).toEqual(['book:a.md#L1-2'])
  })
})

describe('hang marker', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v)
      },
    }
  }

  it('remembers explorers that have not reported yet', () => {
    const storage = memoryStorage()
    markMounting(storage, 'a')
    markMounting(storage, 'b')
    markMounting(storage, 'a')
    expect(readMarkers(storage)).toEqual(['a', 'b'])
    clearMounting(storage, 'a')
    expect(readMarkers(storage)).toEqual(['b'])
  })

  it('treats a broken value as no markers', () => {
    const storage = memoryStorage()
    storage.setItem('corvus.explorer.mounting', '{nope')
    expect(readMarkers(storage)).toEqual([])
  })
})

describe('fixRequest', () => {
  it('names the explorer and its problem', () => {
    expect(fixRequest('Seek', 'abc', { kind: 'froze' })).toMatch(/"Seek" \(id abc\) froze the page/)
    expect(
      fixRequest('Seek', null, {
        kind: 'errors',
        errors: [{ kind: 'error', message: 'boom', line: 3 }],
      }),
    ).toBe(
      'The explorer "Seek" shows errors in my browser. Please fix it and render it again.\n- line 3: boom',
    )
  })
})
