import type { SourceDto } from '@corvus/shared/sources'

type SlashActionId = 'new-chat' | 'model' | 'sources' | 'clear'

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

type SlashCommandGroup = 'Study' | 'Tools' | 'Chat'

export type SlashCommand =
  | {
      id: string
      name: string
      label: string
      description: string
      group: SlashCommandGroup
      icon: ComposerMenuIconKind
      kind: 'prompt'
      canSendEmpty: boolean
      placeholder: string
      aliases?: readonly string[]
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

type ToolMention = {
  name: string
  label: string
  description: string
  icon: ComposerMenuIconKind
  aliases?: readonly string[]
  requires?: 'git' | 'book' | 'editable'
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

export function isCommandAvailable(cmd: SlashCommand, caps: NotebookCapabilities): boolean {
  if (!cmd.requires) return true
  if (cmd.requires === 'git') return caps.hasGit
  if (cmd.requires === 'book') return caps.hasBook
  if (cmd.requires === 'editable') return caps.hasEditable
  if (cmd.requires === 'content') return caps.hasContent
  return true
}

export function isToolAvailable(tool: ToolMention, caps: NotebookCapabilities): boolean {
  if (!tool.requires) return true
  if (tool.requires === 'git') return caps.hasGit
  if (tool.requires === 'book') return caps.hasBook
  if (tool.requires === 'editable') return caps.hasEditable
  return true
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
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
    id: 'cmd:weak',
    name: 'weak',
    label: 'Weak spots',
    description: 'Go over the quiz questions and cards you keep missing',
    group: 'Study',
    icon: 'review',
    kind: 'prompt',
    canSendEmpty: true,
    placeholder: 'Optional topic or deck (Enter for everything)…',
    aliases: ['missed', 'struggling', 'mistakes', 'list_review_history'],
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
    name: 'add_flashcards',
    label: 'Add flashcards',
    description: 'Keep a book passage as cards in your deck for that book',
    icon: 'flashcards',
    aliases: ['card', 'flashcard', 'keep'],
    requires: 'book',
  },
  {
    name: 'record_recall',
    label: 'Record recall',
    description: 'Save how well you recalled a book section',
    icon: 'book',
    aliases: ['recall', 'remember'],
    requires: 'book',
  },
  {
    name: 'record_warmup',
    label: 'Record warm-up',
    description: 'Save warm-up questions to guess at before reading a section',
    icon: 'book',
    aliases: ['warm-up', 'warmup', 'pretest'],
    requires: 'book',
  },
  {
    name: 'set_reading_plan',
    label: 'Reading plan',
    description: 'Set the date to finish a book by, paced day by day',
    icon: 'book',
    aliases: ['plan', 'deadline', 'schedule', 'exam'],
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
    name: 'list_review_history',
    label: 'Review history',
    description: 'Quiz questions and cards you keep missing',
    icon: 'review',
    aliases: ['weak', 'missed', 'mistakes'],
  },
  {
    name: 'log_study',
    label: 'Log study',
    description: 'Record misconceptions, insights, or exercise status',
    icon: 'study-log',
    aliases: ['save-log', 'record'],
  },
]
