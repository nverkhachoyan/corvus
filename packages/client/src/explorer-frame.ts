import type { ChatEvent } from '@corvus/shared/chat'
import type { ExplorerError, ExplorerReport } from '@corvus/shared/explorers'
import {
  KIT_STYLESHEETS,
  KIT_VERSION,
  kitBase,
  kitImportMap,
  MAX_FRAME_HEIGHT,
} from '@corvus/shared/kit'

// Sandboxed <iframe sandbox="allow-scripts" srcdoc> policy: kit-only, no network.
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
  '--cat-1',
  '--cat-2',
  '--cat-3',
  '--cat-4',
  '--cat-5',
  '--cat-6',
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

// Prevents a token value from closing the inline <style> tag.
function cssValue(value: string): string {
  return value.replace(/[<>{};]/g, '')
}

// Escapes JSON so it cannot break out of an inline <script> tag.
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

// Strips document wrapper tags in place so error line numbers map back to agent HTML.
export function agentBody(html: string): string {
  return html
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?(?:html|head|body)(?:\s[^>]*)?>/gi, '')
    .replace(/<meta\s[^>]*http-equiv[^>]*>/gi, '')
}

export type WrapContext = {
  origin: string
  kitVersion?: string
  scheme: 'light' | 'dark'
  tokens: Record<string, string>
  state: unknown
}

const DETECT_AFTER_LOAD_MS = 1500
const DETECT_MAX_MS = 6000

// Injected into the sandboxed iframe before agent markup; plain ES5 for broad parsing.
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
  // Chromium keeps 16 WebGL contexts across all frames and drops the oldest past that, which
  // leaves a blank canvas. The host says so and offers a reload; it isn't the explorer's error.
  var lostSent = false
  document.addEventListener('webglcontextlost', function () {
    if (lostSent) return
    lostSent = true
    send('corvus/context-lost', {})
  }, true)
  ;['alert', 'confirm', 'prompt'].forEach(function (name) {
    window[name] = function () {
      record('error', name + '() is not available in an explorer')
      return name === 'confirm' ? false : null
    }
  })
  // The frame is exactly as tall as the content (the host never lets it scroll), so every
  // change is reported, including content that overflows the body. No requestAnimationFrame:
  // browsers hold it in offscreen frames, and the size is needed before the frame is in view.
  var lastHeight = -1
  function measure() {
    var root = document.documentElement
    var body = document.body
    var rootRect = root.getBoundingClientRect()
    var h = rootRect.height
    if (body) {
      var marginBottom = parseFloat(getComputedStyle(body).marginBottom) || 0
      h = Math.max(h, body.getBoundingClientRect().top - rootRect.top + body.scrollHeight + marginBottom)
    }
    h = Math.ceil(h)
    if (h === lastHeight) return
    lastHeight = h
    send('ui/notifications/size-changed', { height: h })
  }
  var ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
  document.addEventListener('DOMContentLoaded', function () {
    if (ro) {
      ro.observe(document.documentElement)
      ro.observe(document.body)
    }
    measure()
  })
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure)
  // The wheel scrolls the chat: without Ctrl or Cmd it never reaches the explorer's listeners,
  // so none can take it (OrbitControls' zoom, for one). Ctrl+wheel is also a trackpad pinch.
  ;['wheel', 'mousewheel', 'DOMMouseScroll'].forEach(function (type) {
    window.addEventListener(type, function (ev) {
      if (!ev.ctrlKey && !ev.metaKey) ev.stopImmediatePropagation()
    }, { capture: true, passive: true })
  })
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
  window.addEventListener('message', function (ev) {
    if (ev.source !== parentWin) return
    var data = ev.data
    if (!data || data.jsonrpc !== '2.0' || data.method !== 'ui/notifications/host-context-changed') return
    var params = data.params || {}
    var root = document.documentElement
    var vars = (params.styles && params.styles.variables) || {}
    for (var name in vars) {
      if (/^--[a-z0-9-]+$/.test(name) && typeof vars[name] === 'string') root.style.setProperty(name, vars[name])
    }
    if (params.theme === 'light' || params.theme === 'dark') {
      root.setAttribute('data-theme', params.theme)
      root.style.colorScheme = params.theme
    }
    themeFns.forEach(function (fn) {
      try { fn(params.theme) } catch (e) { record('error', 'onTheme: ' + (e && e.message)) }
    })
    try { window.dispatchEvent(new CustomEvent('corvus:theme', { detail: params.theme })) } catch (e) {}
  })
  setTimeout(finish, ${DETECT_MAX_MS})
  window.addEventListener('load', function () {
    measure()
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
    ask: function (text) {
      if (typeof text !== 'string' || !text.trim()) return
      send('ui/message', { text: text.slice(0, 2000) })
    },
    ready: function () { setTimeout(finish, 50) }
  }
})()`

export function wrap(html: string, ctx: WrapContext): { doc: string; agentLine: number } {
  const kitVersion = ctx.kitVersion ?? KIT_VERSION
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
    `<script type="importmap">${scriptJson(kitImportMap(ctx.origin, kitVersion))}</script>`,
    ...KIT_STYLESHEETS.map(
      (sheet) => `<link rel="stylesheet" href="${kitBase(ctx.origin, kitVersion)}${sheet}">`,
    ),
    `<style>:root{${tokens}}html{overflow:hidden!important}</style>`,
  ]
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

export type FrameMessage =
  | { method: 'size'; height: number }
  | { method: 'error'; error: ExplorerError }
  | { method: 'ready'; status: ExplorerReport['status']; errors: ExplorerError[] }
  | { method: 'state'; state: unknown }
  | { method: 'initialized' }
  | { method: 'ask'; text: string }
  | { method: 'contextLost' }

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

// Untrusted frame input: reject malformed or unknown JSON-RPC 2.0 notifications.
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
    case 'ui/message':
      return typeof params.text === 'string' && params.text.trim()
        ? { method: 'ask', text: params.text.slice(0, 2000) }
        : null
    case 'corvus/context-lost':
      return { method: 'contextLost' }
    case 'corvus/state':
      return 'state' in params ? { method: 'state', state: params.state } : null
    default:
      return null
  }
}

export function hostContextMessage(scheme: 'light' | 'dark', tokens: Record<string, string>) {
  return {
    jsonrpc: '2.0' as const,
    method: 'ui/notifications/host-context-changed',
    params: { theme: scheme, styles: { variables: tokens } },
  }
}

export const DEFAULT_FRAME_HEIGHT = 320

// Cap breaks vh feedback loops where frame-sized content grows on each report.
export function frameHeight(requested: number): number {
  return Math.min(Math.max(Math.ceil(requested), 0), MAX_FRAME_HEIGHT)
}

export function tooTallError(height: number): ExplorerError {
  return {
    kind: 'size',
    message:
      `The explorer is ${Math.ceil(height)}px tall and Corvus shows at most ${MAX_FRAME_HEIGHT}px, ` +
      'so the rest is cut off. Make it more compact (about 600px at 390px wide), and use no vh ' +
      'units or full-height layouts.',
  }
}

export type ExplorerCall = {
  toolCallId: string
  title: string
  caption: string
  html: string
  explorerId: string | null
  cites: string[]
  replaces: string | null
  at: number | null
  seq?: number
  status: 'pending' | 'ok' | 'failed' | 'replaced'
}

const EXPLORER_ID_RE = /\(id ([0-9a-f-]{36})\)/

function isRenderExplorer(name: string): boolean {
  return name.replace(/^mcp__corvus__/, '') === 'render_explorer'
}

export function explorerCalls(events: readonly ChatEvent[]): ExplorerCall[] {
  const calls: ExplorerCall[] = []
  const byId = new Map<string, ExplorerCall>()
  for (const [seq, event] of events.entries()) {
    if (event.type === 'tool_call' && isRenderExplorer(event.name)) {
      const input = isRecord(event.input) ? event.input : {}
      if (typeof input.html !== 'string') continue
      const call: ExplorerCall = {
        toolCallId: event.id,
        title: typeof input.title === 'string' ? input.title : 'Explorer',
        caption: typeof input.caption === 'string' ? input.caption : '',
        html: input.html,
        explorerId: null,
        cites: Array.isArray(input.cites)
          ? input.cites.filter((c): c is string => typeof c === 'string')
          : [],
        replaces: typeof input.replaces === 'string' ? input.replaces : null,
        at: typeof event.at === 'number' ? event.at : null,
        seq,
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
  const replaced = new Set(calls.flatMap((c) => (c.replaces ? [c.replaces] : [])))
  for (const call of calls) {
    if (call.explorerId !== null && replaced.has(call.explorerId)) call.status = 'replaced'
  }
  return calls
}

export type PlacedThinking = { key: string; at: number | null; seq: number }

export type AnswerPart<T extends PlacedThinking = PlacedThinking> =
  | { kind: 'text'; text: string }
  | { kind: 'explorer'; call: ExplorerCall; index: number }
  | { kind: 'thinking'; segment: T }

export function splitAnswer<T extends PlacedThinking = PlacedThinking>(
  text: string,
  calls: readonly ExplorerCall[],
  thinking: readonly T[] = [],
): AnswerPart<T>[] {
  const clamp = (at: number) => Math.min(Math.max(at, 0), text.length)
  const placed: { at: number; seq: number; part: AnswerPart<T> }[] = [
    ...calls.map((call, index) => ({
      at: call.at === null ? text.length : clamp(call.at),
      seq: call.seq ?? Number.MAX_SAFE_INTEGER - calls.length + index,
      part: { kind: 'explorer' as const, call, index },
    })),
    ...thinking.map((segment) => ({
      at: segment.at === null ? 0 : clamp(segment.at),
      seq: segment.seq,
      part: { kind: 'thinking' as const, segment },
    })),
  ].sort((a, b) => a.at - b.at || a.seq - b.seq)
  const parts: AnswerPart<T>[] = []
  let from = 0
  for (const { at, part } of placed) {
    const chunk = text.slice(from, at)
    if (chunk.trim()) parts.push({ kind: 'text', text: chunk })
    parts.push(part)
    from = at
  }
  const rest = text.slice(from)
  if (rest.trim()) parts.push({ kind: 'text', text: rest })
  return parts
}

// Marks mounting explorers so one that freezes the main thread doesn't auto-run after reload.
export const HANG_KEY = 'corvus.explorer.mounting'

export type MarkerStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function readMarkers(storage: MarkerStorage): string[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(HANG_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function writeMarkers(storage: MarkerStorage, keys: readonly string[]): void {
  try {
    storage.setItem(HANG_KEY, JSON.stringify(keys.slice(-50)))
  } catch {
    // Storage unavailable (private mode): no marker, no protection.
  }
}

export function markMounting(storage: MarkerStorage, key: string): void {
  const keys = readMarkers(storage)
  if (!keys.includes(key)) writeMarkers(storage, [...keys, key])
}

export function clearMounting(storage: MarkerStorage, key: string): void {
  const keys = readMarkers(storage)
  if (keys.includes(key))
    writeMarkers(
      storage,
      keys.filter((k) => k !== key),
    )
}

export function fixRequest(
  title: string,
  explorerId: string | null,
  problem:
    | { kind: 'froze' }
    | { kind: 'errors'; errors: readonly ExplorerError[] }
    | { kind: 'empty' },
): string {
  const which = explorerId ? `"${title}" (id ${explorerId})` : `"${title}"`
  if (problem.kind === 'froze') {
    return `The explorer ${which} froze the page in my browser. Please fix it (check its loops) and render it again.`
  }
  if (problem.kind === 'empty') {
    return `The explorer ${which} shows nothing in my browser. Please fix it and render it again.`
  }
  const lines = problem.errors
    .slice(0, 5)
    .map((e) => `- ${e.line !== undefined ? `line ${e.line}: ` : ''}${e.message}`)
  return [
    `The explorer ${which} shows errors in my browser. Please fix it and render it again.`,
    ...lines,
  ].join('\n')
}
