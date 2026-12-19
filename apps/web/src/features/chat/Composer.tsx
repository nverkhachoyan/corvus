import './composer.css'
import { providerBrand } from '@corvus/client/models'
import { type ModelChoice, shortModelName } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SourceDto } from '@corvus/shared/sources'
import {
  BookOpen,
  ChevronDown,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  Hash,
  Sparkles,
  Wrench,
  X,
  Zap,
} from 'lucide-react'
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  PromptInput,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from '@/components/ai-elements/prompt-input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useTags } from '../../api/annotations.ts'
import { useNotebookFiles } from '../../api/files.ts'
import { isImeComposing } from '../../lib/platform.ts'
import { useChatDraftText, useChatDraftUnsent } from '../../state/chatDrafts.ts'
import type { ChatContext } from '../../state/draft.ts'
import { BrandIcon } from '../../ui/BrandIcon.tsx'
import { Hint } from '../../ui/Hint.tsx'
import {
  ComposerMenu,
  composerOptionId,
  type MentionCategoryTab,
  renderComposerMenuIcon,
} from './ComposerMenu.tsx'
import { ComposerPlusMenu } from './ComposerPlusMenu.tsx'
import { unsentNotice } from './chatDrafts.logic.ts'
import {
  notebookCapabilities,
  type PromptSlashCommand,
  type SlashCommand,
} from './composerCatalog.logic.ts'
import {
  buildMentionItems,
  buildSlashMenuItems,
  buildTagMenuItems,
  type ComposerMenuItem,
} from './composerMenu.logic.ts'
import { formatCommandPrompt, parseLeadingSlashCommand } from './composerPrompts.logic.ts'
import {
  type ComposerTriggerKind,
  detectComposerTrigger,
  isStandaloneTrigger,
  replaceTriggerText,
} from './composerTrigger.logic.ts'
import { ModelFields, ProviderMark } from './ModelFields.tsx'

type ComposerProps = {
  streaming: boolean
  // Off beside Reader/Review so view keyboard shortcuts keep working until the user clicks in.
  focusOnMount?: boolean
  placeholder?: string
  sources?: readonly SourceDto[]
  providers: readonly ProviderDto[]
  statusLoaded: boolean
  statusError: string | null
  choice: ModelChoice | null
  onChoose: (next: ModelChoice) => void
  notebookDefault: ModelChoice | null
  onMakeNotebookDefault: (choice: ModelChoice) => void
  savingNotebookDefault?: boolean
  notebookDefaultError?: string | null
  onSend: (text: string) => void
  onStop: () => void
  /** Which chat's typed text this is; each chat (and each new chat) keeps its own. */
  draftKey: string
  draft?: { id: number; text: string } | null
  context?: readonly ChatContext[]
  onAddContext?: (item: ChatContext) => void
  onRemoveContext?: (index: number) => void
  onClearContext?: () => void
  onNewChat?: () => void
  onOpenSources?: () => void
  onAddSource?: () => void
}

function ModelPicker({
  providers,
  choice,
  disabled,
  open,
  onOpenChange,
  onChoose,
  notebookDefault,
  onMakeNotebookDefault,
  savingNotebookDefault = false,
  notebookDefaultError = null,
}: {
  providers: readonly ProviderDto[]
  choice: ModelChoice
  disabled: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onChoose: (next: ModelChoice) => void
  notebookDefault: ModelChoice | null
  onMakeNotebookDefault: (choice: ModelChoice) => void
  savingNotebookDefault?: boolean
  notebookDefaultError?: string | null
}) {
  const provider = providers.find((p) => p.id === choice.provider)
  if (!provider) return null
  const available = providers.filter((p) => p.available)
  const model =
    provider.models.find((m) => m.id === choice.model) ??
    provider.models.find((m) => m.id === 'default')
  const efforts = model?.efforts ?? []
  const showEffort = choice.effort !== 'default' && efforts.includes(choice.effort)
  const name = model ? shortModelName(model.label) : provider.label
  const showFast = choice.fastMode && Boolean(model?.fastMode)
  const brand = providerBrand(provider.id)
  const triggerLabel = `Model: ${name} (${provider.label})${showEffort ? `, ${choice.effort} effort` : ''}${showFast ? ', fast' : ''}`
  const isNotebookDefault = notebookDefault !== null && sameChoice(notebookDefault, choice)

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger className="mp-trigger" disabled={disabled} aria-label={triggerLabel}>
        {brand ? (
          <BrandIcon brand={brand} size={15} />
        ) : (
          available.length > 1 && <span className="mp-trigger-provider">{provider.label}</span>
        )}
        <span className="mp-trigger-name">{name}</span>
        {showEffort && <span className="mp-trigger-effort">{choice.effort}</span>}
        {showFast && <Zap size={12} aria-hidden="true" className="mp-trigger-fast" />}
        <ChevronDown size={12} aria-hidden="true" className="mp-trigger-icon" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} className="mp-popup w-auto">
        <PopoverTitle className="sr-only">Model settings</PopoverTitle>
        <ModelFields providers={providers} value={choice} onChange={onChoose} />
        {notebookDefault && (
          <p className="mp-note">
            Notebook default: <ChoiceName choice={notebookDefault} providers={providers} />
          </p>
        )}
        <button
          type="button"
          className="mp-action"
          disabled={isNotebookDefault || savingNotebookDefault}
          onClick={() => onMakeNotebookDefault(choice)}
        >
          {savingNotebookDefault
            ? 'Saving default…'
            : isNotebookDefault
              ? 'This is the notebook default'
              : 'Make this the notebook default'}
        </button>
        {notebookDefaultError && (
          <p className="mp-error" role="alert">
            {notebookDefaultError}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}

function ChoiceName({
  choice,
  providers,
}: {
  choice: ModelChoice
  providers: readonly ProviderDto[]
}) {
  const provider = providers.find((p) => p.id === choice.provider)
  if (!provider) return <span>{choice.provider}</span>
  const option = provider.models.find((m) => m.id === choice.model)
  const model = option && option.label !== 'Default' ? shortModelName(option.label) : null
  if (providerBrand(provider.id) === null) {
    return <span>{model ? `${provider.label} · ${model}` : provider.label}</span>
  }
  return (
    <span className="mp-choice-name">
      <ProviderMark providerId={provider.id} size={13} />
      {model ? (
        <>
          <span className="sr-only">{provider.label} </span>
          {model}
        </>
      ) : (
        provider.label
      )}
    </span>
  )
}

function sameChoice(a: ModelChoice, b: ModelChoice): boolean {
  return (
    a.provider === b.provider &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.fastMode === b.fastMode
  )
}

function contextChipIcon(item: ChatContext, sources: readonly SourceDto[]): ReactNode {
  switch (item.kind) {
    case 'tag':
      return <Hash size={12} aria-hidden="true" className="composer-chip-icon" />
    case 'tool':
      return <Wrench size={12} aria-hidden="true" className="composer-chip-icon" />
    case 'explorer':
      return <Sparkles size={12} aria-hidden="true" className="composer-chip-icon" />
    case 'section':
      return <BookOpen size={12} aria-hidden="true" className="composer-chip-icon" />
    case 'source': {
      const sourceId = item.ref.split(':')[0]
      const src = sources.find((s) => s.id === sourceId)
      if (src?.kind === 'git') {
        return <GitBranch size={12} aria-hidden="true" className="composer-chip-icon" />
      }
      if (src?.kind === 'book') {
        return <BookOpen size={12} aria-hidden="true" className="composer-chip-icon" />
      }
      return <Folder size={12} aria-hidden="true" className="composer-chip-icon" />
    }
    case 'file': {
      const isCode = /\.(?:c|h|cc|cpp|rs|go|py|ts|tsx|js|jsx|sh|sql|css|html|json|yaml|yml)$/i.test(
        item.ref,
      )
      return isCode ? (
        <FileCode2 size={12} aria-hidden="true" className="composer-chip-icon" />
      ) : (
        <FileText size={12} aria-hidden="true" className="composer-chip-icon" />
      )
    }
    default:
      return null
  }
}

export function Composer({
  streaming,
  focusOnMount = true,
  placeholder = 'Ask about your notebook…',
  sources = [],
  providers,
  statusLoaded,
  statusError,
  onSend,
  onStop,
  draftKey,
  draft,
  context = [],
  onAddContext,
  onRemoveContext,
  onClearContext,
  onNewChat,
  onOpenSources,
  onAddSource,
  choice,
  onChoose,
  notebookDefault,
  onMakeNotebookDefault,
  savingNotebookDefault = false,
  notebookDefaultError = null,
}: ComposerProps) {
  const [text, setText] = useChatDraftText(draftKey)
  const [unsent, dismissUnsent] = useChatDraftUnsent(draftKey)
  const [cursor, setCursor] = useState(0)
  const [activeCommand, setActiveCommand] = useState<PromptSlashCommand | null>(null)
  const [prevDraftKey, setPrevDraftKey] = useState(draftKey)
  if (prevDraftKey !== draftKey) {
    setPrevDraftKey(draftKey)
    setCursor(text.length)
    setActiveCommand(null)
  }
  const [plusMenuOpen, setPlusMenuOpen] = useState(false)
  const [mentionCategory, setMentionCategory] = useState<MentionCategoryTab>('all')
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false)

  const regionRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const menuId = useId()
  const inputId = useId()

  // Focus on mount/turn-end only on fine-pointer devices so touch keyboards stay closed.
  const wasStreamingRef = useRef(false)
  useEffect(() => {
    const turnEnded = wasStreamingRef.current && !streaming
    wasStreamingRef.current = streaming
    if (streaming || !(turnEnded || focusOnMount)) return
    if (window.matchMedia('(pointer: fine)').matches) textareaRef.current?.focus()
  }, [streaming, focusOnMount])

  const appliedDraftRef = useRef<number | null>(null)
  useEffect(() => {
    if (!draft || appliedDraftRef.current === draft.id) return
    appliedDraftRef.current = draft.id
    // A passage handed over without words keeps what was typed.
    setText((current) => draft.text || current)
    setPlusMenuOpen(false)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
      setCursor(el.value.length)
    })
  }, [draft, setText])

  // Switching chats, or a refused question coming back, swaps the text without an input event.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the textarea's value changes with these
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [draftKey, unsent])

  const caps = useMemo(
    () =>
      notebookCapabilities(
        sources,
        text.trim().length > 0 || activeCommand !== null || context.length > 0,
      ),
    [sources, text, activeCommand, context.length],
  )

  const tagsQuery = useTags()
  const tags = caps.hasBook ? (tagsQuery.data ?? []) : []

  const detectedTrigger = useMemo(
    () => (streaming ? null : detectComposerTrigger(text, cursor)),
    [streaming, text, cursor],
  )
  const triggerKey = detectedTrigger
    ? `${detectedTrigger.kind}:${detectedTrigger.start}:${detectedTrigger.query}`
    : null

  useEffect(() => {
    if (dismissedKey !== null && dismissedKey !== triggerKey) {
      setDismissedKey(null)
    }
  }, [dismissedKey, triggerKey])

  const activeTrigger =
    detectedTrigger && triggerKey !== dismissedKey
      ? detectedTrigger.kind === 'tag' && tags.length === 0
        ? null
        : detectedTrigger
      : null

  const menuKind: ComposerTriggerKind | null = streaming
    ? null
    : activeTrigger
      ? activeTrigger.kind
      : null
  const menuOpen = menuKind !== null
  const menuQuery = activeTrigger ? activeTrigger.query : ''

  const notebookFilesQuery = useNotebookFiles(
    (plusMenuOpen || menuKind === 'mention') && sources.length > 0,
  )
  const notebookFiles = notebookFilesQuery.data ?? []

  useEffect(() => {
    if (menuKind !== 'mention') setMentionCategory('all')
  }, [menuKind])

  const availableMentionCategories = useMemo(() => {
    const hasFiles = notebookFiles.some((f) => f.sourceKind !== 'book')
    const hasSections = notebookFiles.some((f) => f.sourceKind === 'book')
    const tabs: { id: MentionCategoryTab; label: string }[] = [{ id: 'all', label: 'All' }]
    if (hasFiles || sources.some((s) => s.kind !== 'book')) {
      tabs.push({ id: 'files', label: 'Files' })
    }
    if (hasSections || caps.hasBook) {
      tabs.push({ id: 'sections', label: 'Book' })
    }
    if (sources.length > 0) {
      tabs.push({ id: 'sources', label: 'Sources' })
    }
    if (tags.length > 0) {
      tabs.push({ id: 'tags', label: 'Tags' })
    }
    tabs.push({ id: 'tools', label: 'Tools' })
    return tabs
  }, [notebookFiles, sources, caps.hasBook, tags.length])

  const menuItems = useMemo<ComposerMenuItem[]>(() => {
    if (!menuKind) return []
    if (menuKind === 'slash') {
      return buildSlashMenuItems(menuQuery, caps)
    }
    if (menuKind === 'tag') {
      return buildTagMenuItems(tags, menuQuery)
    }
    const effectiveQuery =
      mentionCategory === 'all' || menuQuery.includes(':')
        ? menuQuery
        : `${mentionCategory}:${menuQuery}`
    return buildMentionItems({
      query: effectiveQuery,
      files: notebookFiles,
      sources,
      tags,
      caps,
    })
  }, [menuKind, menuQuery, caps, tags, mentionCategory, notebookFiles, sources])

  const menuStateKey = `${menuKind ?? ''}:${menuQuery}:${mentionCategory}`
  const [prevMenuStateKey, setPrevMenuStateKey] = useState(menuStateKey)
  if (prevMenuStateKey !== menuStateKey) {
    setPrevMenuStateKey(menuStateKey)
    setActiveIndex(0)
  }

  const clampedIndex = menuItems.length === 0 ? 0 : Math.min(activeIndex, menuItems.length - 1)

  useEffect(() => {
    if (!menuOpen) return
    function handlePointerDown(event: PointerEvent): void {
      if (!regionRef.current?.contains(event.target as Node)) {
        if (triggerKey) setDismissedKey(triggerKey)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [menuOpen, triggerKey])

  const activeProvider = providers.find((p) => p.id === choice?.provider && p.available) ?? null
  const canSend =
    !streaming &&
    activeProvider !== null &&
    (text.trim().length > 0 ||
      (activeCommand !== null && (activeCommand.canSendEmpty || context.length > 0)))

  function resizeTextarea(): void {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }

  function focusTextarea(nextCursor?: number): void {
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      resizeTextarea()
      el.focus()
      if (nextCursor !== undefined) {
        el.setSelectionRange(nextCursor, nextCursor)
        setCursor(nextCursor)
      }
    })
  }

  function runSlashAction(command: Extract<SlashCommand, { kind: 'action' }>): void {
    switch (command.action) {
      case 'new-chat':
        setText('')
        setActiveCommand(null)
        onClearContext?.()
        onNewChat?.()
        return
      case 'model':
        setModelPopoverOpen(true)
        return
      case 'sources':
        onOpenSources?.()
        return
      case 'clear':
        setText('')
        setActiveCommand(null)
        onClearContext?.()
        focusTextarea(0)
        return
    }
  }

  function handleSelectMenuItem(item: ComposerMenuItem, fromPlusMenu = false): void {
    setPlusMenuOpen(false)
    setDismissedKey(null)
    const trigger = fromPlusMenu ? null : activeTrigger

    if (item.selection.kind === 'command') {
      const nextText = trigger
        ? replaceTriggerText(text, trigger.start, trigger.end, '').text.trimStart()
        : text
      if (item.selection.command.kind === 'action') {
        setText(nextText)
        runSlashAction(item.selection.command)
        return
      }
      setActiveCommand(item.selection.command)
      setText(nextText)
      focusTextarea(nextText.length)
      return
    }

    // Context mention (`@` or `#`): attach as a header chip when picked from the `+` menu or
    // when it is the only text in the input; otherwise insert inline so sentences stay natural.
    const attachAsChip = trigger === null || isStandaloneTrigger(text, trigger.start, trigger.end)

    if (attachAsChip) {
      onAddContext?.(item.selection.context)
      if (trigger) {
        const nextText = replaceTriggerText(text, trigger.start, trigger.end, '').text.trim()
        setText(nextText)
        focusTextarea(nextText.length)
      } else {
        focusTextarea()
      }
      return
    }

    const replaced = replaceTriggerText(text, trigger.start, trigger.end, item.selection.inlineText)
    setText(replaced.text)
    focusTextarea(replaced.cursor)
  }

  function submitText(value: string): void {
    if (streaming || activeProvider === null) return

    if (activeCommand) {
      if (!activeCommand.canSendEmpty && value.trim().length === 0 && context.length === 0) return
      const prompt = formatCommandPrompt(activeCommand, value, context.length > 0)
      onSend(prompt)
      setText('')
      setActiveCommand(null)
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
      return
    }

    const leading = parseLeadingSlashCommand(value, caps)
    if (leading) {
      if (leading.command.kind === 'action') {
        setText('')
        if (textareaRef.current) textareaRef.current.style.height = 'auto'
        runSlashAction(leading.command)
        return
      }
      if (leading.command.canSendEmpty || leading.rest.length > 0 || context.length > 0) {
        onSend(formatCommandPrompt(leading.command, leading.rest, context.length > 0))
        setText('')
        if (textareaRef.current) textareaRef.current.style.height = 'auto'
        return
      }
      // Command needs arguments (e.g. `/search`): attach it as a chip and invite input.
      setActiveCommand(leading.command)
      setText('')
      focusTextarea(0)
      return
    }

    const trimmed = value.trim()
    if (trimmed.length === 0) return
    onSend(trimmed)
    setText('')
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    submitText(text)
  }

  function handleInputChange(nextValue: string, nextCursor: number): void {
    setText(nextValue)
    setCursor(nextCursor)
    resizeTextarea()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (menuOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        if (menuItems.length > 0) setActiveIndex((i) => (i + 1) % menuItems.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        if (menuItems.length > 0) {
          setActiveIndex((i) => (i - 1 + menuItems.length) % menuItems.length)
        }
        return
      }
      if (
        menuKind === 'mention' &&
        menuQuery === '' &&
        availableMentionCategories.length > 1 &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      ) {
        event.preventDefault()
        const idx = availableMentionCategories.findIndex((t) => t.id === mentionCategory)
        const step = event.key === 'ArrowRight' ? 1 : -1
        const next =
          availableMentionCategories[
            (idx + step + availableMentionCategories.length) % availableMentionCategories.length
          ]
        if (next) setMentionCategory(next.id)
        return
      }
      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        !event.shiftKey &&
        !isImeComposing(event)
      ) {
        const chosen = menuItems[clampedIndex]
        if (chosen) {
          event.preventDefault()
          handleSelectMenuItem(chosen)
          return
        }
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        if (triggerKey) setDismissedKey(triggerKey)
        return
      }
    }

    if (event.key === 'Backspace' && text.length === 0) {
      if (activeCommand !== null) {
        event.preventDefault()
        setActiveCommand(null)
      } else if (context.length > 0 && onRemoveContext) {
        event.preventDefault()
        onRemoveContext(context.length - 1)
      }
    }
  }

  const effectivePlaceholder = activeCommand ? activeCommand.placeholder : placeholder
  const hasHeaderChips = activeCommand !== null || context.length > 0
  const activeOptionDomId =
    menuOpen && menuItems.length > 0 ? composerOptionId(menuId, clampedIndex) : undefined

  return (
    <div className="composer-region">
      <div className="composer-inner" ref={regionRef}>
        {menuOpen && menuKind && (
          <ComposerMenu
            menuId={menuId}
            kind={menuKind}
            items={menuItems}
            activeIndex={clampedIndex}
            loading={menuKind === 'mention' && notebookFilesQuery.isPending}
            category={mentionCategory}
            availableCategories={availableMentionCategories}
            onCategoryChange={setMentionCategory}
            onHoverIndex={setActiveIndex}
            onSelect={handleSelectMenuItem}
          />
        )}

        {unsent !== null && (
          <div className="composer-unsent" role="alert">
            <p>{unsentNotice(unsent)}</p>
            <button
              type="button"
              className="composer-unsent-dismiss"
              aria-label="Dismiss"
              onClick={dismissUnsent}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <PromptInput
          className="composer-box focus-within:border-[var(--line-strong)] focus-within:shadow-[0_2px_12px_rgb(0_0_0/0.07)]"
          onSubmit={handleSubmit}
        >
          {hasHeaderChips && (
            <PromptInputHeader>
              <ul
                className="composer-context"
                aria-label={
                  activeCommand === null &&
                  context.every((c) => c.kind === undefined || c.kind === 'passage')
                    ? 'Passages with this question'
                    : 'Context and commands with this question'
                }
              >
                {activeCommand && (
                  <li className="composer-chip composer-chip--command">
                    <span className="composer-chip-icon">
                      {renderComposerMenuIcon(activeCommand.icon, 13)}
                    </span>
                    <span className="composer-chip-text">
                      <span className="composer-chip-label mono">/{activeCommand.name}</span>
                    </span>
                    <button
                      type="button"
                      className="composer-chip-remove"
                      aria-label={`Remove /${activeCommand.name} command`}
                      onClick={() => {
                        setActiveCommand(null)
                        textareaRef.current?.focus()
                      }}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                )}
                {context.map((c, i) => (
                  <li
                    key={`${c.kind ?? 'passage'}|${c.ref}|${c.quote ?? ''}`}
                    className={
                      c.kind === 'tool'
                        ? 'composer-chip composer-chip--tool'
                        : c.kind === 'tag'
                          ? 'composer-chip composer-chip--tag'
                          : 'composer-chip'
                    }
                  >
                    {contextChipIcon(c, sources)}
                    <span className="composer-chip-text">
                      <span
                        className={
                          c.kind === 'file' || c.kind === 'tag'
                            ? 'composer-chip-label mono'
                            : 'composer-chip-label'
                        }
                      >
                        {c.label}
                      </span>
                      {c.quote && <span className="composer-chip-quote">“{c.quote}”</span>}
                    </span>
                    <button
                      type="button"
                      className="composer-chip-remove"
                      aria-label={`Remove ${c.label}`}
                      onClick={() => onRemoveContext?.(i)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </PromptInputHeader>
          )}
          <label className="sr-only" htmlFor={inputId}>
            Ask Corvus about your study sources
          </label>
          <PromptInputTextarea
            id={inputId}
            ref={textareaRef}
            className="composer-textarea"
            placeholder={effectivePlaceholder}
            value={text}
            role={menuOpen ? 'combobox' : undefined}
            aria-expanded={menuOpen ? true : undefined}
            aria-controls={menuOpen ? menuId : undefined}
            aria-activedescendant={activeOptionDomId}
            aria-autocomplete={menuOpen ? 'list' : undefined}
            onChange={(event) =>
              handleInputChange(
                event.target.value,
                event.target.selectionStart ?? event.target.value.length,
              )
            }
            onClick={(event) =>
              setCursor(event.currentTarget.selectionStart ?? event.currentTarget.value.length)
            }
            onKeyUp={(event) =>
              setCursor(event.currentTarget.selectionStart ?? event.currentTarget.value.length)
            }
            onKeyDown={handleKeyDown}
            onSubmitKey={() => submitText(text)}
          />

          <PromptInputFooter className="composer-bar">
            <PromptInputTools>
              <ComposerPlusMenu
                open={plusMenuOpen}
                onOpenChange={setPlusMenuOpen}
                disabled={streaming}
                sources={sources}
                files={notebookFiles}
                filesLoading={notebookFilesQuery.isPending}
                tags={tags}
                caps={caps}
                onAddSource={() => {
                  setPlusMenuOpen(false)
                  onAddSource?.()
                }}
                onSelectItem={(item) => handleSelectMenuItem(item, true)}
              />

              {activeProvider && choice ? (
                <ModelPicker
                  providers={providers}
                  choice={choice}
                  disabled={streaming}
                  open={modelPopoverOpen}
                  onOpenChange={setModelPopoverOpen}
                  onChoose={onChoose}
                  notebookDefault={notebookDefault}
                  onMakeNotebookDefault={onMakeNotebookDefault}
                  savingNotebookDefault={savingNotebookDefault}
                  notebookDefaultError={notebookDefaultError}
                />
              ) : (
                <span
                  className={
                    statusLoaded && statusError
                      ? 'composer-status composer-status--error'
                      : 'composer-status'
                  }
                  role="status"
                >
                  {!statusLoaded
                    ? 'Checking providers…'
                    : (statusError ?? 'No agent CLI installed')}
                </span>
              )}
            </PromptInputTools>

            {streaming ? (
              <Hint label="Stop" side="top" align="end">
                <PromptInputSubmit status="streaming" onStop={onStop} className="composer-send" />
              </Hint>
            ) : (
              <Hint label="Send (Enter)" side="top" align="end">
                <PromptInputSubmit status="ready" disabled={!canSend} className="composer-send" />
              </Hint>
            )}
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  )
}
