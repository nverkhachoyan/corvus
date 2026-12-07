import './composer-plus-menu.css'
import type { TagCountDto } from '@corvus/shared/books'
import type { NotebookFileDto } from '@corvus/shared/notebooks'
import type { SourceDto } from '@corvus/shared/sources'
import { BookOpen, FilePlus2, FileText, Folder, Hash, Plus, Slash, Wrench } from 'lucide-react'
import { Fragment, type KeyboardEvent, useEffect, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { renderComposerMenuIcon } from './ComposerMenu.tsx'
import type { NotebookCapabilities } from './composerCatalog.logic.ts'
import {
  buildMentionItems,
  buildSlashMenuItems,
  buildTagMenuItems,
  type ComposerMenuItem,
  groupComposerMenuItems,
} from './composerMenu.logic.ts'

const SUBMENU_LIMIT = 200

const ROOT_MENU_CLASS =
  'cpm-menu w-56 max-w-[calc(100vw-24px)] max-h-[min(420px,70dvh)] overflow-y-auto p-1.5'
const ROOT_ITEM_CLASS = 'cpm-item gap-2.5 whitespace-nowrap rounded-md px-2.5 py-2'
const SUB_COMPACT_CLASS =
  'cpm-sub flex w-64 max-w-[calc(100vw-24px)] max-h-[min(360px,58dvh)] flex-col overflow-hidden p-0'
const SUB_WIDE_CLASS =
  'cpm-sub flex w-80 max-w-[calc(100vw-24px)] max-h-[min(360px,58dvh)] flex-col overflow-hidden p-0'
const SUB_ITEM_CLASS = 'cpm-sub-item gap-2.5 rounded-md px-2.5 py-2'
const SUB_LABEL_CLASS = 'cpm-label section-label px-2.5 pt-2 pb-1'
const SUB_EMPTY_CLASS = 'cpm-sub-empty px-2.5 py-3'

type SubmenuSearchProps = {
  value: string
  onChange: (value: string) => void
  placeholder: string
  ariaLabel: string
}

/**
 * Sticky search input at the top of a scrollable `+` flyout submenu.
 * Stops typing keys from reaching Base UI's menu typeahead so filtering stays smooth.
 */
function SubmenuSearch({ value, onChange, placeholder, ariaLabel }: SubmenuSearchProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      if (value.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        onChange('')
      }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      return
    }
    event.stopPropagation()
  }

  return (
    <div className="cpm-search-wrap">
      <input
        type="text"
        className="cpm-search-input"
        placeholder={placeholder}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  )
}

type ComposerPlusMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  disabled: boolean
  sources: readonly SourceDto[]
  files: readonly NotebookFileDto[]
  filesLoading: boolean
  tags: readonly TagCountDto[]
  caps: NotebookCapabilities
  onAddSource: () => void
  onSelectItem: (item: ComposerMenuItem) => void
}

/**
 * The composer's `+` menu: groups workspace actions, slash commands, agent tools, and taggable
 * context (files, book sections, sources, annotation tags) under one quiet trigger button, with
 * searchable, scrollable flyout submenus.
 */
export function ComposerPlusMenu({
  open,
  onOpenChange,
  disabled,
  sources,
  files,
  filesLoading,
  tags,
  caps,
  onAddSource,
  onSelectItem,
}: ComposerPlusMenuProps) {
  const [commandQuery, setCommandQuery] = useState('')
  const [toolQuery, setToolQuery] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [sectionQuery, setSectionQuery] = useState('')
  const [tagQuery, setTagQuery] = useState('')

  useEffect(() => {
    if (!open) {
      setCommandQuery('')
      setToolQuery('')
      setFileQuery('')
      setSectionQuery('')
      setTagQuery('')
    }
  }, [open])

  const commandGroups = groupComposerMenuItems(buildSlashMenuItems(commandQuery, caps))
  const toolItems = buildMentionItems({
    query: `tools:${toolQuery}`,
    files: [],
    sources,
    tags: [],
    caps,
    limit: SUBMENU_LIMIT,
  })
  const sourceItems = buildMentionItems({
    query: 'sources:',
    files: [],
    sources,
    tags: [],
    caps,
    limit: SUBMENU_LIMIT,
  })
  const fileItems = buildMentionItems({
    query: `files:${fileQuery}`,
    files,
    sources,
    tags: [],
    caps,
    limit: SUBMENU_LIMIT,
  })
  const sectionItems = buildMentionItems({
    query: `sections:${sectionQuery}`,
    files,
    sources,
    tags: [],
    caps,
    limit: SUBMENU_LIMIT,
  })
  const tagItems = buildTagMenuItems(tags, tagQuery, SUBMENU_LIMIT)

  const hasNonBookSources = sources.some((s) => s.kind !== 'book')

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        className="composer-plus-btn"
        disabled={disabled}
        aria-label="Add context, command, or tool"
      >
        <Plus size={16} aria-hidden="true" />
      </DropdownMenuTrigger>

      <DropdownMenuContent side="top" align="start" sideOffset={8} className={ROOT_MENU_CLASS}>
        <DropdownMenuGroup className="flex flex-col gap-0.5">
          <DropdownMenuItem className={ROOT_ITEM_CLASS} onClick={onAddSource}>
            <FilePlus2 size={15} aria-hidden="true" className="cpm-icon" />
            <span>Add source…</span>
          </DropdownMenuItem>

          {sourceItems.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger closeDelay={200} className={ROOT_ITEM_CLASS}>
                <Folder size={15} aria-hidden="true" className="cpm-icon" />
                <span>Sources</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={6} className={SUB_COMPACT_CLASS}>
                <div className="cpm-sub-scroll">
                  <DropdownMenuGroup className="flex flex-col gap-0.5">
                    {sourceItems.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        className={SUB_ITEM_CLASS}
                        onClick={() => onSelectItem(item)}
                      >
                        <span className="cpm-icon">{renderComposerMenuIcon(item.icon)}</span>
                        <span className="cpm-sub-text">
                          <span className={item.monoTitle ? 'cpm-sub-title mono' : 'cpm-sub-title'}>
                            {item.title}
                          </span>
                          {item.meta && (
                            <span
                              className={
                                item.metaTone === 'warning'
                                  ? 'cpm-sub-meta cpm-sub-meta--warning mono tabular'
                                  : 'cpm-sub-meta mono tabular'
                              }
                            >
                              {item.meta}
                            </span>
                          )}
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </div>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="my-1.5" />

        <DropdownMenuGroup className="flex flex-col gap-0.5">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger closeDelay={200} className={ROOT_ITEM_CLASS}>
              <Slash size={15} aria-hidden="true" className="cpm-icon" />
              <span>Commands</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent sideOffset={6} className={SUB_WIDE_CLASS}>
              <SubmenuSearch
                value={commandQuery}
                onChange={setCommandQuery}
                placeholder="Search commands…"
                ariaLabel="Search commands"
              />
              <div className="cpm-sub-scroll">
                {commandGroups.length === 0 ? (
                  <DropdownMenuGroup>
                    <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                      No matching commands
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                ) : (
                  commandGroups.map((group, gi) => (
                    <Fragment key={group.label}>
                      {gi > 0 && <DropdownMenuSeparator className="my-1.5" />}
                      <DropdownMenuGroup className="flex flex-col gap-0.5">
                        <DropdownMenuLabel className={SUB_LABEL_CLASS}>
                          {group.label}
                        </DropdownMenuLabel>
                        {group.entries.map(({ item }) => (
                          <DropdownMenuItem
                            key={item.id}
                            className={SUB_ITEM_CLASS}
                            onClick={() => onSelectItem(item)}
                          >
                            <span
                              className="cpm-icon"
                              data-kind={
                                item.icon === 'quiz' ||
                                item.icon === 'flashcards' ||
                                item.icon === 'explorer'
                                  ? item.icon
                                  : undefined
                              }
                            >
                              {renderComposerMenuIcon(item.icon)}
                            </span>
                            <span className="cpm-sub-col">
                              <span className="cpm-sub-title mono">{item.title}</span>
                              {item.subtitle && (
                                <span className="cpm-sub-desc">{item.subtitle}</span>
                              )}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </Fragment>
                  ))
                )}
              </div>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger closeDelay={200} className={ROOT_ITEM_CLASS}>
              <Wrench size={15} aria-hidden="true" className="cpm-icon" />
              <span>Tools</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent sideOffset={6} className={SUB_WIDE_CLASS}>
              <SubmenuSearch
                value={toolQuery}
                onChange={setToolQuery}
                placeholder="Search tools…"
                ariaLabel="Search tools"
              />
              <div className="cpm-sub-scroll">
                <DropdownMenuGroup className="flex flex-col gap-0.5">
                  {toolItems.length === 0 ? (
                    <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                      No matching tools
                    </DropdownMenuItem>
                  ) : (
                    toolItems.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        className={SUB_ITEM_CLASS}
                        onClick={() => onSelectItem(item)}
                      >
                        <span
                          className="cpm-icon"
                          data-kind={
                            item.icon === 'quiz' ||
                            item.icon === 'flashcards' ||
                            item.icon === 'explorer'
                              ? item.icon
                              : undefined
                          }
                        >
                          {renderComposerMenuIcon(item.icon)}
                        </span>
                        <span className="cpm-sub-col">
                          <span className="cpm-sub-title">{item.title}</span>
                          {item.subtitle && <span className="cpm-sub-desc">{item.subtitle}</span>}
                        </span>
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuGroup>
              </div>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          {hasNonBookSources && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger closeDelay={200} className={ROOT_ITEM_CLASS}>
                <FileText size={15} aria-hidden="true" className="cpm-icon" />
                <span>Files</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={6} className={SUB_WIDE_CLASS}>
                <SubmenuSearch
                  value={fileQuery}
                  onChange={setFileQuery}
                  placeholder="Search files…"
                  ariaLabel="Search files"
                />
                <div className="cpm-sub-scroll">
                  <DropdownMenuGroup className="flex flex-col gap-0.5">
                    {filesLoading ? (
                      <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                        Loading files…
                      </DropdownMenuItem>
                    ) : fileItems.length === 0 ? (
                      <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                        {fileQuery.trim().length > 0
                          ? 'No matching files'
                          : 'No files in this notebook'}
                      </DropdownMenuItem>
                    ) : (
                      fileItems.map((item) => (
                        <DropdownMenuItem
                          key={item.id}
                          className={SUB_ITEM_CLASS}
                          onClick={() => onSelectItem(item)}
                        >
                          <span className="cpm-icon">{renderComposerMenuIcon(item.icon)}</span>
                          <span className="cpm-sub-col">
                            <span className="cpm-sub-row">
                              <span className="cpm-sub-title mono">{item.title}</span>
                              {item.meta && (
                                <span className="cpm-sub-meta cpm-sub-meta--warning mono tabular">
                                  {item.meta}
                                </span>
                              )}
                            </span>
                            {item.subtitle && (
                              <span className="cpm-sub-desc mono">{item.subtitle}</span>
                            )}
                          </span>
                        </DropdownMenuItem>
                      ))
                    )}
                  </DropdownMenuGroup>
                </div>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}

          {caps.hasBook && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger closeDelay={200} className={ROOT_ITEM_CLASS}>
                <BookOpen size={15} aria-hidden="true" className="cpm-icon" />
                <span>Book sections</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={6} className={SUB_WIDE_CLASS}>
                <SubmenuSearch
                  value={sectionQuery}
                  onChange={setSectionQuery}
                  placeholder="Search book sections…"
                  ariaLabel="Search book sections"
                />
                <div className="cpm-sub-scroll">
                  <DropdownMenuGroup className="flex flex-col gap-0.5">
                    {filesLoading ? (
                      <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                        Loading sections…
                      </DropdownMenuItem>
                    ) : sectionItems.length === 0 ? (
                      <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                        {sectionQuery.trim().length > 0
                          ? 'No matching sections'
                          : 'No book sections found'}
                      </DropdownMenuItem>
                    ) : (
                      sectionItems.map((item) => (
                        <DropdownMenuItem
                          key={item.id}
                          className={SUB_ITEM_CLASS}
                          onClick={() => onSelectItem(item)}
                        >
                          <span className="cpm-icon">{renderComposerMenuIcon(item.icon)}</span>
                          <span className="cpm-sub-col">
                            <span className="cpm-sub-title">{item.title}</span>
                            {item.subtitle && <span className="cpm-sub-desc">{item.subtitle}</span>}
                          </span>
                        </DropdownMenuItem>
                      ))
                    )}
                  </DropdownMenuGroup>
                </div>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}

          {tags.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger closeDelay={200} className={ROOT_ITEM_CLASS}>
                <Hash size={15} aria-hidden="true" className="cpm-icon" />
                <span>Tagged passages</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={6} className={SUB_COMPACT_CLASS}>
                {tags.length > 6 && (
                  <SubmenuSearch
                    value={tagQuery}
                    onChange={setTagQuery}
                    placeholder="Search tags…"
                    ariaLabel="Search tags"
                  />
                )}
                <div className="cpm-sub-scroll">
                  <DropdownMenuGroup className="flex flex-col gap-0.5">
                    {tagItems.length === 0 ? (
                      <DropdownMenuItem className={SUB_EMPTY_CLASS} disabled>
                        No matching tags
                      </DropdownMenuItem>
                    ) : (
                      tagItems.map((item) => (
                        <DropdownMenuItem
                          key={item.id}
                          className={SUB_ITEM_CLASS}
                          onClick={() => onSelectItem(item)}
                        >
                          <span className="cpm-icon">{renderComposerMenuIcon(item.icon)}</span>
                          <span className="cpm-sub-text">
                            <span className="cpm-sub-title mono">{item.title}</span>
                            {item.subtitle && (
                              <span className="cpm-sub-meta tabular">{item.subtitle}</span>
                            )}
                          </span>
                        </DropdownMenuItem>
                      ))
                    )}
                  </DropdownMenuGroup>
                </div>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
