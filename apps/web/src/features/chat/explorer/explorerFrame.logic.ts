import type { ChatEvent, ExplorerError, ExplorerReport } from '@corvus/shared'

// Built explorers (ADR-0015): agent-written HTML run in <iframe sandbox="allow-scripts" srcdoc>.
// wrap() turns that HTML into a whole document whose CSP and bootstrap come before any agent
// markup. The frame talks to the host over JSON-RPC 2.0 notifications on postMessage, named
// after MCP Apps where the meaning matches.

export const KIT_VERSION = 'v1'

/** The kit's base URL on Corvus's own origin, e.g. `https://host/kit/v1/`. */
export function kitBase(origin: string): string {
  return `${origin}/kit/${KIT_VERSION}/`
}

export function kitImportMap(origin: string): { imports: Record<string, string> } {
  const base = kitBase(origin)
  return {
    imports: {
      three: `${base}three.js`,
      'three/addons/': `${base}three-addons/`,
      d3: `${base}d3.js`,
      '@observablehq/plot': `${base}plot.js`,
    },
  }
}

/** The frame's whole policy: Corvus sends none, so nothing outside this applies. */
export function explorerCsp(origin: string): string {
  const kit = `${origin}/kit/`
  return [
    "default-src 'none'",
    `script-src ${kit} 'unsafe-inline'`,
    `style-src ${kit} 'unsafe-inline'`,
    `font-src ${kit} data:`,
    'img-src data: blob:',
    'media-src data: blob:',
    'worker-src blob:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
}

/** The theme tokens (styles/tokens.css) an explorer gets, read live from the host page. */
export const TOKEN_NAMES = [
  '--bg',
  '--surface',
  '--surface-2',
  '--surface-3',
  '--ink',
  '--ink-2',
  '--ink-3',
  '--line',
  '--line-strong',
  '--primary',
  '--primary-fill',
  '--primary-fill-hover',
  '--on-primary',
  '--primary-soft',
  '--primary-soft-hover',
  '--primary-line',
  '--success',
  '--success-soft',
  '--warning',
  '--warning-soft',
  '--warning-line',
  '--danger',
  '--danger-fill',
  '--danger-soft',
  '--danger-line',
  '--font-sans',
  '--font-mono',
  '--radius-sm',
  '--radius-md',
  '--radius-lg',
  '--text-xs',
  '--text-sm',
  '--text-md',
  '--text-base',
  '--text-lg',
  '--text-xl',
  '--text-2xl',
  '--text-3xl',
] as const

export function readTokens(getValue: (name: string) => string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const name of TOKEN_NAMES) {
    const value = getValue(name).trim()
    if (value) tokens[name] = value
  }
  return tokens
}

/** Keeps a token value from closing the <style> it is written into. */
function cssValue(value: string): string {
  return value.replace(/[<>{};]/g, '')
}

/** JSON that is safe inside an inline <script> (no `</script>` or `<!--`). */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * The agent's HTML as body content. A full document's wrapper tags (doctype, html, head,
 * body) are blanked out where they stand, so its head and body content keep their lines and
 * an error's line in the frame maps straight back to the agent's line.
 */
export function agentBody(html: string): string {
  return html
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?(?:html|head|body)(?:\s[^>]*)?>/gi, '')
    .replace(/<meta\s[^>]*http-equiv[^>]*>/gi, '')
}

export type WrapContext = {
  origin: string
  scheme: 'light' | 'dark'
  tokens: Record<string, string>
  state: unknown
}

/** How long the frame watches for errors after `load`, and at most from the start. */
export const DETECT_AFTER_LOAD_MS = 1500
export const DETECT_MAX_MS = 6000

/**
 * Runs in the frame before any agent code: error capture, size reports, `window.corvus`, and
 * the end-of-window render report. Plain ES5-ish so it parses everywhere. `__corvus` holds
 * the state, and `line` is where the agent's HTML starts in this document.
 */
const BOOTSTRAP = `(function () {
  var boot = window.__corvus
  var parentWin = window.parent
  var errors = []
  var seen = {}
  var done = false
  var themeFns = []
  function send(method, params) {
    parentWin.postMessage({ jsonrpc: '2.0', method: method, params: params }, '*')
  }
  function agentLine(line) {
    if (typeof line !== 'number' || line < boot.line) return undefined
    return line - boot.line + 1
  }
  function record(kind, message, line, col) {
    var text = String(message || 'Unknown error').slice(0, 500)
    var key = kind + '|' + text + '|' + line
    if (seen[key] || errors.length >= 20) return
    seen[key] = true
    var entry = { kind: kind, message: text }
    var mapped = agentLine(line)
    if (mapped !== undefined) {
      entry.line = mapped
      if (typeof col === 'number') entry.col = col
    }
    errors.push(entry)
    send('corvus/error', entry)
  }
  window.addEventListener('error', function (ev) {
    var target = ev.target
    if (target && target !== window && target.tagName) {
      var url = target.src || target.href || ''
      record('resource', 'Failed to load <' + target.tagName.toLowerCase() + '> ' + url)
      return
    }
    var message = ev.error && ev.error.name ? ev.error.name + ': ' + ev.error.message : ev.message
    record('error', message, ev.lineno, ev.colno)
  }, true)
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev.reason
    record('rejection', r && r.message ? (r.name ? r.name + ': ' : '') + r.message : String(r))
  })
  document.addEventListener('securitypolicyviolation', function (ev) {
    record('csp', 'Blocked ' + (ev.blockedURI || 'inline content') + ' (' + ev.effectiveDirective +
      '). Only the Corvus kit loads; there is no network.', ev.lineNumber, ev.columnNumber)
  })
  ;['alert', 'confirm', 'prompt'].forEach(function (name) {
    window[name] = function () {
      record('error', name + '() is not available in an explorer')
      return name === 'confirm' ? false : null
    }
  })
  var lastHeight = 0
  var pending = false
  function measure() {
    pending = false
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height)
    if (Math.abs(h - lastHeight) <= 1) return
    lastHeight = h
    send('ui/notifications/size-changed', { height: h })
  }
  function schedule() {
    if (pending) return
    pending = true
    requestAnimationFrame(measure)
  }
  if (typeof ResizeObserver === 'function') {
    var ro = new ResizeObserver(schedule)
    ro.observe(document.documentElement)
    document.addEventListener('DOMContentLoaded', function () { ro.observe(document.body) })
  }
  function looksEmpty() {
    var body = document.body
    if (!body) return true
    if (body.querySelector('canvas, svg, img, video')) return false
    var all = body.querySelectorAll('*')
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect()
      if (r.width > 40 && r.height > 40) return false
    }
    return true
  }
  function finish() {
    if (done) return
    done = true
    var empty = errors.length === 0 && looksEmpty()
    send('corvus/ready', {
      status: errors.length > 0 ? 'errors' : empty ? 'empty' : 'ok',
      errors: errors.slice()
    })
  }
  setTimeout(finish, ${DETECT_MAX_MS})
  window.addEventListener('load', function () {
    schedule()
    send('ui/notifications/initialized', {})
    setTimeout(finish, ${DETECT_AFTER_LOAD_MS})
  })
  window.corvus = {
    state: boot.state,
    saveState: function (obj) {
      var json
      try { json = JSON.stringify(obj) } catch (e) { record('error', 'saveState: ' + e.message); return }
      if (json === undefined) return
      if (json.length > 16384) { record('error', 'saveState: state is larger than 16 KB'); return }
      this.state = JSON.parse(json)
      send('corvus/state', { state: this.state })
    },
    color: function (name) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    },
    onTheme: function (fn) { if (typeof fn === 'function') themeFns.push(fn) },
    ready: function () { setTimeout(finish, 50) }
  }
})()`

/** The whole srcdoc for an explorer, and the line its agent HTML starts on. */
export function wrap(html: string, ctx: WrapContext): { doc: string; agentLine: number } {
  const tokens = Object.entries(ctx.tokens)
    .map(([name, value]) => `${name}:${cssValue(value)};`)
    .join('')
  const head = [
    '<!doctype html>',
    `<html lang="en" data-theme="${ctx.scheme}" style="color-scheme:${ctx.scheme}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${explorerCsp(ctx.origin)}">`,
    `<script type="importmap">${scriptJson(kitImportMap(ctx.origin))}</script>`,
    `<link rel="stylesheet" href="${kitBase(ctx.origin)}corvus.css">`,
    `<style>:root{${tokens}}</style>`,
  ]
  // The bootstrap needs the agent's start line, which depends on the bootstrap's own length.
  const bootLines = BOOTSTRAP.split('\n').length
  const agentLine = head.length + 1 + bootLines + 3 + 1
  head.push(
    `<script>window.__corvus = ${scriptJson({ state: ctx.state ?? null, line: agentLine })}</script>`,
    `<script>${BOOTSTRAP}</script>`,
    '</head>',
    '<body>',
    '<!-- corvus:agent-start -->',
  )
  return { doc: `${head.join('\n')}\n${agentBody(html)}\n</body>\n</html>\n`, agentLine }
}

// Frame → host messages

export type FrameMessage =
  | { method: 'size'; height: number }
  | { method: 'error'; error: ExplorerError }
  | { method: 'ready'; status: ExplorerReport['status']; errors: ExplorerError[] }
  | { method: 'state'; state: unknown }
  | { method: 'initialized' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseError(value: unknown): ExplorerError | null {
  if (!isRecord(value) || typeof value.kind !== 'string' || typeof value.message !== 'string') {
    return null
  }
  return {
    kind: value.kind.slice(0, 40),
    message: value.message.slice(0, 500),
    ...(typeof value.line === 'number' ? { line: value.line } : {}),
    ...(typeof value.col === 'number' ? { col: value.col } : {}),
  }
}

/** A message from the frame, or null for anything malformed. The frame is untrusted. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data) || data.jsonrpc !== '2.0' || typeof data.method !== 'string') return null
  const params = isRecord(data.params) ? data.params : {}
  switch (data.method) {
    case 'ui/notifications/size-changed':
      return typeof params.height === 'number' && Number.isFinite(params.height)
        ? { method: 'size', height: params.height }
        : null
    case 'ui/notifications/initialized':
      return { method: 'initialized' }
    case 'corvus/error': {
      const error = parseError(params)
      return error ? { method: 'error', error } : null
    }
    case 'corvus/ready': {
      const status = params.status
      if (status !== 'ok' && status !== 'errors' && status !== 'empty') return null
      const errors = Array.isArray(params.errors)
        ? params.errors.flatMap((e) => parseError(e) ?? []).slice(0, 20)
        : []
      return { method: 'ready', status, errors }
    }
    case 'corvus/state':
      return 'state' in params ? { method: 'state', state: params.state } : null
    default:
      return null
  }
}

export const MIN_FRAME_HEIGHT = 160
export const DEFAULT_FRAME_HEIGHT = 320

/** The frame's height: what it asks for, kept between 160px and min(80vh, 900px). */
export function clampHeight(requested: number, viewportHeight: number): number {
  const max = Math.max(MIN_FRAME_HEIGHT, Math.min(viewportHeight * 0.8, 900))
  return Math.round(Math.min(Math.max(requested, MIN_FRAME_HEIGHT), max))
}

// Explorers in a turn's events

export type ExplorerCall = {
  toolCallId: string
  title: string
  caption: string
  html: string
  /** The stored explorer's id, from the tool result; null until it arrives. */
  explorerId: string | null
  /** pending: no result yet; failed: the result was an error (it rendered with errors). */
  status: 'pending' | 'ok' | 'failed'
}

const EXPLORER_ID_RE = /\(id ([0-9a-f-]{36})\)/

function isRenderExplorer(name: string): boolean {
  return name.replace(/^mcp__corvus__/, '') === 'render_explorer'
}

/** The render_explorer calls in a turn's events, in order, with their results. */
export function explorerCalls(events: readonly ChatEvent[]): ExplorerCall[] {
  const calls: ExplorerCall[] = []
  const byId = new Map<string, ExplorerCall>()
  for (const event of events) {
    if (event.type === 'tool_call' && isRenderExplorer(event.name)) {
      const input = isRecord(event.input) ? event.input : {}
      if (typeof input.html !== 'string') continue
      const call: ExplorerCall = {
        toolCallId: event.id,
        title: typeof input.title === 'string' ? input.title : 'Explorer',
        caption: typeof input.caption === 'string' ? input.caption : '',
        html: input.html,
        explorerId: null,
        status: 'pending',
      }
      calls.push(call)
      byId.set(event.id, call)
    } else if (event.type === 'tool_result') {
      const call = byId.get(event.id)
      if (!call) continue
      call.explorerId = EXPLORER_ID_RE.exec(event.output)?.[1] ?? null
      call.status = event.isError ? 'failed' : 'ok'
    }
  }
  return calls
}
