import type { TagCountDto } from '@corvus/shared/books'
import type { NotebookFileDto } from '@corvus/shared/notebooks'
import type { SourceDto } from '@corvus/shared/sources'
import type { ChatContext } from '../../state/draft.ts'

export type ComposerTriggerKind = 'slash' | 'mention' | 'tag'

export type ComposerTrigger = {
  kind: ComposerTriggerKind
  /** Text typed after the trigger symbol (without `/`, `@`, or `#`). */
  query: string
  /** Inclusive index of the trigger character in the textarea value. */
  start: number
  /** Caret index (exclusive end of the active trigger token). */
  end: number
}

export type SlashActionId = 'new-chat' | 'model' | 'sources' | 'clear'

export type ComposerMenuIconKind =
  | 'quiz'
  | 'flashcards'
  | 'explorer'
  | 'explain'
  | 'review'
  | 'summarize'
  | 'study-log'
  | 'pin'
  | 'search'
  | 'changes'
  | 'git'
  | 'tag'
  | 'progress'
  | 'edit'
  | 'new-chat'
  | 'model'
  | 'sources'
  | 'clear'
  | 'file'
  | 'code'
  | 'book'
  | 'folder'
  | 'tool'

export type SlashCommandGroup = 'Study' | 'Tools' | 'Chat'

export type SlashCommand =
  | {
      id: string
      /** Command name without leading `/` (e.g. `quiz`). */
      name: string
      label: string
      description: string
      group: SlashCommandGroup
      icon: ComposerMenuIconKind
      kind: 'prompt'
      /** Whether submitting with empty text (and no context) is valid. */
      canSendEmpty: boolean
      /** Placeholder shown in the composer while this command is active. */
      placeholder: string
      /** Optional search aliases (e.g. `cards` for `/flashcards`). */
      aliases?: readonly string[]
      /** Requirement for showing this command in the current notebook. */
      requires?: 'git' | 'book' | 'editable'
    }
  | {
      id: string
      name: string
      label: string
      description: string
      group: SlashCommandGroup
      icon: ComposerMenuIconKind
      kind: 'action'
      action: SlashActionId
      aliases?: readonly string[]
      requires?: 'content'
    }

export type PromptSlashCommand = Extract<SlashCommand, { kind: 'prompt' }>

export type ToolMention = {
  /** Exact Corvus MCP tool name (e.g. `render_explorer`, `git`). */
  name: string
  label: string
  description: string
  icon: ComposerMenuIconKind
  aliases?: readonly string[]
  requires?: 'git' | 'book' | 'editable'
}

export type ComposerMenuGroup =
  | 'Study'
  | 'Tools'
  | 'Chat'
  | 'Files'
  | 'Book sections'
  | 'Sources'
  | 'Tags'

export type ComposerMenuSelection =
  | { kind: 'command'; command: SlashCommand }
  | {
      kind: 'context'
      context: ChatContext
      /** Text inserted when triggered inline inside an existing sentence. */
      inlineText: string
    }

export type ComposerMenuItem = {
  id: string
  group: ComposerMenuGroup
  title: string
  subtitle?: string
  meta?: string
  /** Optional status tone for badges (e.g. uncommitted git file). */
  metaTone?: 'warning' | 'muted'
  icon: ComposerMenuIconKind
  /** Whether the title/subtitle should render in monospace. */
  monoTitle?: boolean
  monoSubtitle?: boolean
  selection: ComposerMenuSelection
}

export type ComposerMenuSection = {
  label: ComposerMenuGroup
  entries: { item: ComposerMenuItem; index: number }[]
}

export type NotebookCapabilities = {
  hasGit: boolean
  hasBook: boolean
  hasEditable: boolean
  hasSources: boolean
  hasContent: boolean
}

export function notebookCapabilities(
  sources: readonly SourceDto[],
  hasContent: boolean,
): NotebookCapabilities {
  return {
    hasGit: sources.some((s) => s.kind === 'git'),
    hasBook: sources.some((s) => s.kind === 'book'),
    hasEditable: sources.some((s) => s.editable),
    hasSources: sources.length > 0,
    hasContent,
  }
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  // Study workflows
  {
    id: 'cmd:quiz',
    name: 'quiz',
    label: 'Quiz',
    description: 'Generate a multiple-choice quiz saved to the Library',
    group: 'Study',
    icon: 'quiz',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Topic or scope (optional — press Enter to run)…',
    aliases: ['test', 'questions', 'save_quiz'],
  },
  {
    id: 'cmd:flashcards',
    name: 'flashcards',
    label: 'Flashcards',
    description: 'Generate a flashcard deck saved to the Library',
    group: 'Study',
    icon: 'flashcards',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Topic or key terms (optional — press Enter to run)…',
    aliases: ['cards', 'deck', 'save_flashcards'],
  },
  {
    id: 'cmd:explorer',
    name: 'explorer',
    label: 'Explorer',
    description: 'Build an interactive visualization or simulation',
    group: 'Study',
    icon: 'explorer',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Concept or passage to visualize…',
    aliases: ['viz', 'visual', 'plot', 'interactive', 'render_explorer'],
  },
  {
    id: 'cmd:explain',
    name: 'explain',
    label: 'Explain',
    description: 'Walk through a concept, file, or passage simply',
    group: 'Study',
    icon: 'explain',
    kind: 'prompt',
    canSendEmpty: false,
    placeholder: 'What should Corvus explain? (tag files with @)…',
    aliases: ['walkthrough', 'intuition', 'teach'],
  },
  {
    id: 'cmd:review',
    name: 'review',
    label: 'Review',
    description: 'Review code or exercises with hints, not full solutions',
    group: 'Study',
    icon: 'review',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Files or exercise to review (Enter for latest work)…',
    aliases: ['code-review', 'feedback', 'check'],
  },
  {
    id: 'cmd:summarize',
    name: 'summarize',
    label: 'Summarize',
    description: 'Summarize key ideas from files, chapters, or sources',
    group: 'Study',
    icon: 'summarize',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'What to summarize (optional — press Enter for notebook)…',
    aliases: ['summary', 'tldr', 'recap'],
  },
  {
    id: 'cmd:log',
    name: 'log',
    label: 'Save to study log',
    description: 'Log misconceptions, insights, or exercise status',
    group: 'Study',
    icon: 'study-log',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'What to record (optional — Enter to save this chat)…',
    aliases: ['study-log', 'misconception', 'log_study'],
  },
  {
    id: 'cmd:pin',
    name: 'pin',
    label: 'Pin aside',
    description: 'Pin a short explanation onto a book passage',
    group: 'Study',
    icon: 'pin',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Note to pin onto the passage…',
    aliases: ['aside', 'pin_aside'],
    requires: 'book',
  },

  // Tools
  {
    id: 'cmd:search',
    name: 'search',
    label: 'Search sources',
    description: 'Full-text search across indexed sources',
    group: 'Tools',
    icon: 'search',
    kind: 'prompt',
    canSendEmpty: false,
    placeholder: 'Key terms or identifiers to search for…',
    aliases: ['find', 'grep'],
  },
  {
    id: 'cmd:changes',
    name: 'changes',
    label: 'Recent changes',
    description: 'Inspect recent git commits and uncommitted work',
    group: 'Tools',
    icon: 'changes',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Optional focus or commit range (Enter for recent work)…',
    aliases: ['commits', 'recent_changes', 'week'],
    requires: 'git',
  },
  {
    id: 'cmd:git',
    name: 'git',
    label: 'Git',
    description: 'Run a git command (diff, status, log, blame…)',
    group: 'Tools',
    icon: 'git',
    kind: 'prompt',
    canSendEmpty: false,
    placeholder: 'e.g. diff, status, log -n 5, blame ch6/load_buf.c…',
    aliases: ['diff', 'blame', 'branch'],
    requires: 'git',
  },
  {
    id: 'cmd:marks',
    name: 'marks',
    label: 'Tagged passages',
    description: 'Go over passages you tagged or annotated',
    group: 'Tools',
    icon: 'tag',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Optional tag (e.g. #confused) or press Enter…',
    aliases: ['annotations', 'tags', 'highlights', 'notes', 'list_annotations'],
    requires: 'book',
  },
  {
    id: 'cmd:progress',
    name: 'progress',
    label: 'Where am I?',
    description: 'Check study log, reading progress, and recent work',
    group: 'Tools',
    icon: 'progress',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Optional focus (or press Enter for overview)…',
    aliases: ['where', 'status', 'list_study_log'],
  },
  {
    id: 'cmd:edit',
    name: 'edit',
    label: 'Edit file',
    description: 'Ask Corvus to edit a file in an editable source',
    group: 'Tools',
    icon: 'edit',
    kind: 'prompt',
    canSendEmpty: false,
    placeholder: 'Tag a file with @ and describe the change…',
    aliases: ['modify', 'write', 'edit_file'],
    requires: 'editable',
  },

  // Chat UI actions
  {
    id: 'cmd:new',
    name: 'new',
    label: 'New chat',
    description: 'Start a fresh conversation',
    group: 'Chat',
    icon: 'new-chat',
    kind: 'action',
    action: 'new-chat',
    aliases: ['reset', 'fresh'],
  },
  {
    id: 'cmd:model',
    name: 'model',
    label: 'Switch model',
    description: 'Open provider, model, and effort settings',
    group: 'Chat',
    icon: 'model',
    kind: 'action',
    action: 'model',
    aliases: ['provider', 'effort', 'fast'],
  },
  {
    id: 'cmd:sources',
    name: 'sources',
    label: 'Manage sources',
    description: 'Open the Sources view for this notebook',
    group: 'Chat',
    icon: 'sources',
    kind: 'action',
    action: 'sources',
    aliases: ['add-source', 'repos', 'books'],
  },
  {
    id: 'cmd:clear',
    name: 'clear',
    label: 'Clear composer',
    description: 'Clear current text, command, and tagged chips',
    group: 'Chat',
    icon: 'clear',
    kind: 'action',
    action: 'clear',
    requires: 'content',
  },
]

export const TOOL_MENTIONS: readonly ToolMention[] = [
  {
    name: 'render_explorer',
    label: 'Explorer',
    description: 'Build an interactive HTML/JS visual in chat',
    icon: 'explorer',
    aliases: ['viz', 'plot', 'simulation', 'interactive'],
  },
  {
    name: 'save_quiz',
    label: 'Quiz builder',
    description: 'Create and save a multiple-choice quiz',
    icon: 'quiz',
    aliases: ['quiz', 'questions'],
  },
  {
    name: 'save_flashcards',
    label: 'Flashcard builder',
    description: 'Create and save a flashcard deck',
    icon: 'flashcards',
    aliases: ['flashcards', 'cards', 'deck'],
  },
  {
    name: 'search',
    label: 'Search',
    description: 'Full-text search across indexed study sources',
    icon: 'search',
    aliases: ['find', 'fts'],
  },
  {
    name: 'read',
    label: 'Read file',
    description: 'Read exact lines from a source ref',
    icon: 'file',
    aliases: ['open', 'cat'],
  },
  {
    name: 'git',
    label: 'Git',
    description: 'Run allowlisted git commands (diff, log, blame, status)',
    icon: 'git',
    aliases: ['diff', 'blame', 'commit'],
    requires: 'git',
  },
  {
    name: 'recent_changes',
    label: 'Recent changes',
    description: 'Inspect recent commits and uncommitted files',
    icon: 'changes',
    aliases: ['commits', 'history'],
    requires: 'git',
  },
  {
    name: 'edit_file',
    label: 'Edit file',
    description: 'Apply targeted text edits to an editable source',
    icon: 'edit',
    aliases: ['patch', 'modify'],
    requires: 'editable',
  },
  {
    name: 'write_file',
    label: 'Write file',
    description: 'Create or rewrite a file in an editable source',
    icon: 'edit',
    aliases: ['create'],
    requires: 'editable',
  },
  {
    name: 'list_annotations',
    label: 'Annotations',
    description: 'Read your tagged book passages and notes',
    icon: 'tag',
    aliases: ['marks', 'tags', 'highlights'],
    requires: 'book',
  },
  {
    name: 'book_toc',
    label: 'Book contents',
    description: 'Browse chapters, sections, and reading progress',
    icon: 'book',
    aliases: ['toc', 'chapters', 'outline'],
    requires: 'book',
  },
  {
    name: 'pin_aside',
    label: 'Pin aside',
    description: 'Pin a note or explorer onto a book paragraph',
    icon: 'pin',
    aliases: ['aside', 'pin'],
    requires: 'book',
  },
  {
    name: 'list_study_log',
    label: 'Study log',
    description: 'Inspect open misconceptions and exercises',
    icon: 'study-log',
    aliases: ['misconceptions', 'progress'],
  },
  {
    name: 'log_study',
    label: 'Log study',
    description: 'Record misconceptions, insights, or exercise status',
    icon: 'study-log',
    aliases: ['save-log', 'record'],
  },
]

const TRIGGER_PRECEDE_RE = /[\s(["']/
const SLASH_TOKEN_RE = /^[ \t]*\/([a-z0-9-]*)$/i
const MENTION_TOKEN_RE = /(?:^|[\s(["'])@([^\s]*)$/
const TAG_TOKEN_RE = /(?:^|[\s(["'])#([a-zA-Z0-9_-]*)$/

/**
 * Detects an active `/`, `@`, or `#` trigger right before the caret (`cursor`).
 * - `/` only activates as the first non-whitespace token in the composer so paths and URLs never trigger it.
 * - `@` activates at start or after whitespace / opening punctuation (ignoring emails like `a@b`).
 * - `#` activates at start or after whitespace / opening punctuation with no trailing space (ignoring `# Heading`).
 */
export function detectComposerTrigger(text: string, cursor: number): ComposerTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, safeCursor)

  const slashMatch = SLASH_TOKEN_RE.exec(before)
  if (slashMatch) {
    const query = slashMatch[1] ?? ''
    const start = before.lastIndexOf('/')
    return { kind: 'slash', query, start, end: safeCursor }
  }

  const mentionMatch = MENTION_TOKEN_RE.exec(before)
  if (mentionMatch) {
    const query = mentionMatch[1] ?? ''
    const start = safeCursor - query.length - 1
    if (start === 0 || TRIGGER_PRECEDE_RE.test(before[start - 1] ?? '')) {
      return { kind: 'mention', query, start, end: safeCursor }
    }
  }

  const tagMatch = TAG_TOKEN_RE.exec(before)
  if (tagMatch) {
    const query = tagMatch[1] ?? ''
    const start = safeCursor - query.length - 1
    if (start === 0 || TRIGGER_PRECEDE_RE.test(before[start - 1] ?? '')) {
      return { kind: 'tag', query, start, end: safeCursor }
    }
  }

  return null
}

/** True when nothing but whitespace exists outside `[start, end)`. */
export function isStandaloneTrigger(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start)
  const after = text.slice(end)
  return before.trim().length === 0 && after.trim().length === 0
}

/** Replaces `[start, end)` in `text` with `replacement` and returns the new text and caret. */
export function replaceTriggerText(
  text: string,
  start: number,
  end: number,
  replacement: string,
): { text: string; cursor: number } {
  const next = `${text.slice(0, start)}${replacement}${text.slice(end)}`
  return { text: next, cursor: start + replacement.length }
}

function isCommandAvailable(cmd: SlashCommand, caps: NotebookCapabilities): boolean {
  if (!cmd.requires) return true
  if (cmd.requires === 'git') return caps.hasGit
  if (cmd.requires === 'book') return caps.hasBook
  if (cmd.requires === 'editable') return caps.hasEditable
  if (cmd.requires === 'content') return caps.hasContent
  return true
}

function isToolAvailable(tool: ToolMention, caps: NotebookCapabilities): boolean {
  if (!tool.requires) return true
  if (tool.requires === 'git') return caps.hasGit
  if (tool.requires === 'book') return caps.hasBook
  if (tool.requires === 'editable') return caps.hasEditable
  return true
}

/** Simple ranked match score (higher is better, 0 means no match). */
function matchScore(query: string, candidates: readonly (string | null | undefined)[]): number {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return 1

  let best = 0
  for (let i = 0; i < candidates.length; i++) {
    const raw = candidates[i]
    if (!raw) continue
    const text = raw.toLowerCase()
    // Earlier candidate fields (e.g. filename / command name) rank slightly higher.
    const fieldBoost = i === 0 ? 10 : 0

    if (text === q) {
      best = Math.max(best, 100 + fieldBoost)
      continue
    }
    if (text.startsWith(q)) {
      best = Math.max(best, 80 + fieldBoost)
      continue
    }
    const idx = text.indexOf(q)
    if (idx !== -1) {
      const prev = text[idx - 1]
      const atBoundary =
        prev === '/' || prev === ':' || prev === '-' || prev === '_' || prev === ' '
      best = Math.max(best, (atBoundary ? 65 : 45) + fieldBoost)
      continue
    }

    // Subsequence fuzzy match (e.g. `lbc` -> `load_buf.c`).
    let qi = 0
    for (let ti = 0; ti < text.length && qi < q.length; ti++) {
      if (text[ti] === q[qi]) qi++
    }
    if (qi === q.length) {
      best = Math.max(best, 20 + fieldBoost)
    }
  }
  return best
}

const CODE_EXT_RE =
  /\.(?:c|h|cc|cpp|hpp|rs|go|py|ts|tsx|js|jsx|mjs|cjs|java|kt|rb|sh|bash|zsh|sql|css|scss|html|json|yaml|yml|toml|Makefile|mk)$/i

function isCodePath(path: string): boolean {
  const name = path.split('/').at(-1) ?? path
  return name === 'Makefile' || CODE_EXT_RE.test(name)
}

function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

/** Slash commands available for the notebook, filtered and ranked by `query`. */
export function buildSlashMenuItems(query: string, caps: NotebookCapabilities): ComposerMenuItem[] {
  const scored: { item: ComposerMenuItem; score: number; order: number }[] = []
  const available = SLASH_COMMANDS.filter((cmd) => isCommandAvailable(cmd, caps))

  for (let i = 0; i < available.length; i++) {
    const cmd = available[i]
    if (!cmd) continue
    const score = matchScore(query, [cmd.name, cmd.label, ...(cmd.aliases ?? []), cmd.description])
    if (score === 0) continue
    scored.push({
      score,
      order: i,
      item: {
        id: cmd.id,
        group: cmd.group,
        title: `/${cmd.name}`,
        subtitle: cmd.description,
        meta: cmd.kind === 'action' ? 'action' : undefined,
        icon: cmd.icon,
        monoTitle: true,
        selection: { kind: 'command', command: cmd },
      },
    })
  }

  if (query.trim().length > 0) {
    scored.sort((a, b) => b.score - a.score || a.order - b.order)
  }
  return scored.map((s) => s.item)
}

/** Parses a leading `/command [rest]` if the user typed it directly and pressed Enter. */
export function parseLeadingSlashCommand(
  text: string,
  caps: NotebookCapabilities,
): { command: SlashCommand; rest: string } | null {
  const trimmed = text.trim()
  const match = /^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(trimmed)
  if (!match?.[1]) return null
  const name = match[1].toLowerCase()
  const cmd = SLASH_COMMANDS.find(
    (c) =>
      isCommandAvailable(c, caps) &&
      (c.name === name || (c.aliases?.some((a) => a.toLowerCase() === name) ?? false)),
  )
  if (!cmd) return null
  return { command: cmd, rest: (match[2] ?? '').trim() }
}

/** Turns a prompt slash command + optional user text into a clear, natural agent prompt. */
export function formatCommandPrompt(
  command: PromptSlashCommand,
  text: string,
  hasContext: boolean,
): string {
  const body = text.trim()
  switch (command.name) {
    case 'quiz':
      if (body) return `Make a quiz on ${body.replace(/[.\s]+$/, '')}.`
      return hasContext
        ? 'Make a quiz on the attached context.'
        : "Make a quiz on this week's work."
    case 'flashcards':
      if (body) return `Make a flashcard deck on ${body.replace(/[.\s]+$/, '')}.`
      return hasContext
        ? 'Make a flashcard deck on the attached context.'
        : 'Make a flashcard deck on the key terms from my recent study.'
    case 'explorer':
      if (body) return `Build an interactive explorer for ${body.replace(/[.\s]+$/, '')}.`
      return hasContext
        ? 'Build an interactive explorer for the attached context.'
        : 'Build an interactive explorer for a key concept from my recent study.'
    case 'explain':
      if (body) return `Explain ${body.replace(/[.\s]+$/, '')}.`
      return 'Explain the attached context simply.'
    case 'review':
      if (body) {
        return `Review ${body.replace(/[.\s]+$/, '')} with hints and feedback, without handing over full solutions.`
      }
      return hasContext
        ? 'Review the attached files with hints and feedback, without handing over full solutions.'
        : 'Review my latest code and uncommitted changes with hints and feedback, without handing over full solutions.'
    case 'summarize':
      if (body) return `Summarize the main ideas of ${body.replace(/[.\s]+$/, '')}.`
      return hasContext
        ? 'Summarize the main ideas of the attached context.'
        : 'Summarize the main ideas of this notebook.'
    case 'log':
      if (body) return `Save this to my study log: ${body}`
      return 'Save the key misconceptions, insights, or exercise progress from this chat to my study log.'
    case 'pin':
      if (body) return `Pin an aside to the passage: ${body}`
      return 'Pin a concise aside explaining the attached passage.'
    case 'search':
      return body ? `Search my sources for: ${body}` : 'Search my sources.'
    case 'changes':
      return body
        ? `Show my recent commits and uncommitted changes related to: ${body}`
        : 'Show my recent commits and uncommitted changes.'
    case 'git':
      return body
        ? `Run \`git ${body}\` on my repository and explain the output.`
        : 'Run `git status` on my repository and explain the output.'
    case 'marks':
      return body
        ? `Go over my tagged passages matching: ${body}`
        : 'Go over the passages I tagged and annotated.'
    case 'progress':
      return body
        ? `Where am I with ${body.replace(/[.\s]+$/, '')}? Check my study log, reading progress, and recent work.`
        : 'Where am I? Summarize my study log, reading progress, and recent work.'
    case 'edit':
      return body ? `Edit the file to: ${body}` : 'Edit the attached file.'
    default:
      return body
  }
}

type MentionCategoryFilter = 'files' | 'sections' | 'sources' | 'tags' | 'tools' | null

function parseMentionFilter(rawQuery: string): { filter: MentionCategoryFilter; query: string } {
  const match = /^(files?|sections?|books?|sources?|tags?|tools?):(.*)$/i.exec(rawQuery)
  if (!match?.[1]) return { filter: null, query: rawQuery }
  const key = match[1].toLowerCase()
  const rest = match[2] ?? ''
  if (key.startsWith('file')) return { filter: 'files', query: rest }
  if (key.startsWith('sec') || key.startsWith('book')) return { filter: 'sections', query: rest }
  if (key.startsWith('source')) return { filter: 'sources', query: rest }
  if (key.startsWith('tag')) return { filter: 'tags', query: rest }
  if (key.startsWith('tool')) return { filter: 'tools', query: rest }
  return { filter: null, query: rawQuery }
}

function sourceIcon(kind: SourceDto['kind']): ComposerMenuIconKind {
  if (kind === 'git') return 'git'
  if (kind === 'book') return 'book'
  if (kind === 'folder') return 'folder'
  return 'file'
}

function sourceMeta(source: SourceDto): string {
  if (source.kind === 'book') {
    const ch = source.book?.chapters.length ?? 0
    return ch > 0 ? `${ch} ${ch === 1 ? 'chapter' : 'chapters'}` : 'book'
  }
  if (source.kind === 'git') {
    return source.git?.uncommitted ? `±${source.git.uncommitted}` : `${source.files} files`
  }
  if (source.kind === 'file') return 'upload'
  return `${source.files} files`
}

function gitChangeMap(sources: readonly SourceDto[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const source of sources) {
    if (!source.git) continue
    for (const change of source.git.changes) {
      const code = change.status.trim()
      if (code) map.set(`${source.id}:${change.path}`, code)
    }
  }
  return map
}

export type BuildMentionItemsInput = {
  query: string
  files: readonly NotebookFileDto[]
  sources: readonly SourceDto[]
  tags: readonly TagCountDto[]
  caps: NotebookCapabilities
  /** Override per-category item cap (used by scrollable `+` flyout submenus). */
  limit?: number
}

/**
 * Builds ranked `@` mention menu items across files, book sections, sources, annotation tags,
 * and Corvus agent tools. Supports optional category prefixes (`files:`, `tools:`, `tags:`,
 * `sources:`).
 */
export function buildMentionItems({
  query,
  files,
  sources,
  tags,
  caps,
  limit,
}: BuildMentionItemsInput): ComposerMenuItem[] {
  const { filter, query: term } = parseMentionFilter(query)
  const hasTerm = term.trim().length > 0
  const changes = gitChangeMap(sources)

  const fileItems: { item: ComposerMenuItem; score: number }[] = []
  const sectionItems: { item: ComposerMenuItem; score: number }[] = []
  const sourceItems: { item: ComposerMenuItem; score: number }[] = []
  const tagItems: { item: ComposerMenuItem; score: number }[] = []
  const toolItems: { item: ComposerMenuItem; score: number }[] = []

  if (filter === null || filter === 'files' || filter === 'sections') {
    for (const f of files) {
      const isSection = f.sourceKind === 'book'
      if (filter === 'files' && isSection) continue
      if (filter === 'sections' && !isSection) continue

      const name = isSection ? (f.title ?? fileName(f.path)) : fileName(f.path)
      const changeCode = changes.get(f.ref)
      const baseScore = matchScore(term, [name, f.path, f.ref, f.detail])
      if (baseScore === 0) continue

      // Boost uncommitted git files so active work floats to the top.
      const score = baseScore + (changeCode ? 15 : 0)

      if (isSection) {
        const label = f.detail ? `${name} · ${f.detail}` : name
        sectionItems.push({
          score,
          item: {
            id: `section:${f.ref}`,
            group: 'Book sections',
            title: name,
            subtitle: f.detail ? `${f.sourceId} · ${f.detail}` : f.ref,
            icon: 'book',
            selection: {
              kind: 'context',
              context: { ref: f.ref, label, quote: null, kind: 'section' },
              inlineText: `\`${f.ref}\` `,
            },
          },
        })
      } else {
        fileItems.push({
          score,
          item: {
            id: `file:${f.ref}`,
            group: 'Files',
            title: name,
            subtitle: f.ref,
            meta: changeCode,
            metaTone: changeCode ? 'warning' : undefined,
            icon: isCodePath(f.path) ? 'code' : 'file',
            monoTitle: true,
            monoSubtitle: true,
            selection: {
              kind: 'context',
              context: { ref: f.ref, label: name, quote: null, kind: 'file' },
              inlineText: `\`${f.ref}\` `,
            },
          },
        })
      }
    }
  }

  if (filter === null || filter === 'sources') {
    for (const src of sources) {
      const title = src.kind === 'book' ? (src.book?.title ?? src.id) : src.id
      const score = matchScore(term, [src.id, title, src.kind])
      if (score === 0) continue
      const ref = src.kind === 'file' && src.file ? `${src.id}:${src.file.path}` : `${src.id}:`
      sourceItems.push({
        score,
        item: {
          id: `source:${src.id}`,
          group: 'Sources',
          title,
          subtitle: src.kind === 'book' ? src.id : src.kind,
          meta: sourceMeta(src),
          metaTone: src.git?.uncommitted ? 'warning' : 'muted',
          icon: sourceIcon(src.kind),
          monoTitle: src.kind !== 'book',
          selection: {
            kind: 'context',
            context: { ref, label: title, quote: null, kind: 'source' },
            inlineText: `\`${ref}\` `,
          },
        },
      })
    }
  }

  if (filter === null || filter === 'tags') {
    for (const t of tags) {
      const label = `#${t.tag}`
      const score = matchScore(term, [t.tag, label])
      if (score === 0) continue
      tagItems.push({
        score,
        item: {
          id: `tag:${t.tag}`,
          group: 'Tags',
          title: label,
          subtitle: `${t.count} ${t.count === 1 ? 'passage' : 'passages'}`,
          icon: 'tag',
          monoTitle: true,
          selection: {
            kind: 'context',
            context: { ref: label, label, quote: null, kind: 'tag' },
            inlineText: `${label} `,
          },
        },
      })
    }
  }

  if (filter === null || filter === 'tools') {
    for (const tool of TOOL_MENTIONS) {
      if (!isToolAvailable(tool, caps)) continue
      const score = matchScore(term, [
        tool.name,
        tool.label,
        ...(tool.aliases ?? []),
        tool.description,
      ])
      if (score === 0) continue
      toolItems.push({
        score,
        item: {
          id: `tool:${tool.name}`,
          group: 'Tools',
          title: tool.label,
          subtitle: tool.description,
          meta: tool.name,
          icon: tool.icon,
          selection: {
            kind: 'context',
            context: { ref: tool.name, label: tool.label, quote: null, kind: 'tool' },
            inlineText: `\`${tool.name}\` `,
          },
        },
      })
    }
  }

  fileItems.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
  sectionItems.sort((a, b) => b.score - a.score)
  sourceItems.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
  tagItems.sort((a, b) => b.score - a.score)
  toolItems.sort((a, b) => b.score - a.score)

  const fileLimit = limit ?? (filter === 'files' ? 40 : hasTerm ? 12 : 8)
  const sectionLimit = limit ?? (filter === 'sections' ? 40 : hasTerm ? 10 : 6)
  const sourceLimit = limit ?? (filter === 'sources' ? 30 : 6)
  const tagLimit = limit ?? (filter === 'tags' ? 40 : 6)
  const toolLimit = limit ?? (filter === 'tools' ? 30 : hasTerm ? 8 : 6)

  return [
    ...fileItems.slice(0, fileLimit).map((e) => e.item),
    ...sectionItems.slice(0, sectionLimit).map((e) => e.item),
    ...sourceItems.slice(0, sourceLimit).map((e) => e.item),
    ...tagItems.slice(0, tagLimit).map((e) => e.item),
    ...toolItems.slice(0, toolLimit).map((e) => e.item),
  ]
}

/** Builds `#` annotation tag autocomplete items. */
export function buildTagMenuItems(
  tags: readonly TagCountDto[],
  query: string,
  limit = 40,
): ComposerMenuItem[] {
  const scored: { item: ComposerMenuItem; score: number }[] = []
  for (const t of tags) {
    const label = `#${t.tag}`
    const score = matchScore(query, [t.tag, label])
    if (score === 0) continue
    scored.push({
      score,
      item: {
        id: `tag:${t.tag}`,
        group: 'Tags',
        title: label,
        subtitle: `${t.count} ${t.count === 1 ? 'passage' : 'passages'}`,
        icon: 'tag',
        monoTitle: true,
        selection: {
          kind: 'context',
          context: { ref: label, label, quote: null, kind: 'tag' },
          inlineText: `${label} `,
        },
      },
    })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.item)
}

/** Groups flat menu items by `group` while preserving their flat keyboard index. */
export function groupComposerMenuItems(items: readonly ComposerMenuItem[]): ComposerMenuSection[] {
  const sections: ComposerMenuSection[] = []
  const byLabel = new Map<ComposerMenuGroup, ComposerMenuSection>()
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item) continue
    let section = byLabel.get(item.group)
    if (!section) {
      section = { label: item.group, entries: [] }
      byLabel.set(item.group, section)
      sections.push(section)
    }
    section.entries.push({ item, index: i })
  }
  return sections
}
