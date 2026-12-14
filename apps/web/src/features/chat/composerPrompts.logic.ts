import {
  isCommandAvailable,
  type NotebookCapabilities,
  type PromptSlashCommand,
  SLASH_COMMANDS,
  type SlashCommand,
} from './composerCatalog.logic.ts'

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
    case 'weak': {
      const scope = body ? ` on ${body.replace(/[.\s]+$/, '')}` : ''
      return `What do I keep getting wrong in Review${scope}? Go over the quiz questions and flashcards I miss most, explain the idea behind each from the sources, and suggest what to do next.`
    }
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
