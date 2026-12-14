import type { ChatContext } from '../../state/draft.ts'

export function mergeContext(
  current: readonly ChatContext[],
  added: readonly ChatContext[],
): ChatContext[] {
  const out = [...current]
  for (const c of added) {
    if (!out.some((o) => o.ref === c.ref && o.quote === c.quote && o.kind === c.kind)) out.push(c)
  }
  return out
}

export function explorerContext(id: string, title: string): ChatContext {
  return { ref: id, label: title.replace(/\s+/g, ' ').trim(), quote: null, kind: 'explorer' }
}

export function contextPrompt(context: readonly ChatContext[], text: string): string {
  if (context.length === 0) return text
  const parts = context.map((c) => {
    if (c.kind === 'tag') return `Tagged \`${c.ref}\`:`
    if (c.kind === 'tool') return `Using tool \`${c.ref}\` (${c.label}):`
    if (c.kind === 'explorer') return `About explorer \`${c.ref}\` (${c.label}):`
    const head = `About \`${c.ref}\` (${c.label}):`
    return c.quote ? `${head}\n> ${c.quote.replace(/\s*\n\s*/g, ' ')}` : head
  })
  return text.length > 0 ? `${parts.join('\n\n')}\n\n${text}` : parts.join('\n\n')
}

const PASSAGE_RE = /^About `([^`\n]+)` \(([^\n]*)\):(?:\n> ([^\n]*))?$/
const TAG_RE = /^Tagged `(#[^`\n]+)`:$/
const TOOL_RE = /^Using tool `([^`\n]+)` \(([^\n]*)\):$/
const EXPLORER_RE = /^About explorer `([^`\n]+)` \(([^\n]*)\):$/

export function splitContextPrompt(content: string): { context: ChatContext[]; text: string } {
  const parts = content.split('\n\n')
  const context: ChatContext[] = []
  let at = 0
  for (; at < parts.length; at++) {
    const part = parts[at] ?? ''
    const passage = PASSAGE_RE.exec(part)
    if (passage?.[1]) {
      context.push({ ref: passage[1], label: passage[2] ?? '', quote: passage[3] ?? null })
      continue
    }
    const tag = TAG_RE.exec(part)
    if (tag?.[1]) {
      context.push({ ref: tag[1], label: tag[1], quote: null, kind: 'tag' })
      continue
    }
    const explorer = EXPLORER_RE.exec(part)
    if (explorer?.[1]) {
      context.push({ ref: explorer[1], label: explorer[2] ?? '', quote: null, kind: 'explorer' })
      continue
    }
    const tool = TOOL_RE.exec(part)
    if (tool?.[1]) {
      context.push({ ref: tool[1], label: tool[2] ?? tool[1], quote: null, kind: 'tool' })
      continue
    }
    break
  }
  if (context.length === 0 || at === parts.length) return { context: [], text: content }
  return { context, text: parts.slice(at).join('\n\n') }
}
