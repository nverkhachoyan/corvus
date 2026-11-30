import './source-tree.css'
import type { ListEntryDto, SourceDto } from '@corvus/shared'
import { BookOpen, ChevronRight, FileCode2, FileText, Folder, GitBranch } from 'lucide-react'
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react'
import { useDirectory } from '../../api/files.ts'
import { readStored, writeStored } from '../../lib/storage.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { navigate, useRoute } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { isCodeFile } from '../files/DirListing.tsx'
import { chapterLabel } from '../reader/book.logic.ts'
import {
  type ChangeMarks,
  changeMarks,
  changeWord,
  fileSourceRef,
  nodeKey,
  parseExpanded,
  sourceDetailParts,
  sourceKindLabel,
  toggleExpanded,
} from './sourceTree.logic.ts'

export const SOURCE_TREE_STORAGE_KEY = 'corvus.sourceTree'

type SourceTreeProps = {
  sources: readonly SourceDto[]
  loading: boolean
  /** The status poll could not reach the server: one line says so instead. */
  offline: boolean
  error: string | null
  /** Base ref (`source:path`) of the file open in the panel, highlighted in the tree. */
  activeRef: string | null
  onOpenFile: (ref: string) => void
  onManage: () => void
  onAdd: () => void
}

/** The body of the rail's Sources section: one expandable file tree per source. */
export function SourceTree({
  sources,
  loading,
  offline,
  error,
  activeRef,
  onOpenFile,
  onManage,
  onAdd,
}: SourceTreeProps) {
  const [expanded, setExpanded] = useState(() => parseExpanded(readStored(SOURCE_TREE_STORAGE_KEY)))

  function toggle(key: string): void {
    setExpanded((current) => {
      const next = toggleExpanded(current, key)
      writeStored(SOURCE_TREE_STORAGE_KEY, JSON.stringify([...next]))
      return next
    })
  }

  let body: ReactNode
  if (offline) {
    body = (
      <button type="button" className="source-tree-note" onClick={onManage}>
        <span className="status-bead status-bead--danger" aria-hidden="true" />
        <span>Server offline</span>
      </button>
    )
  } else if (error && sources.length === 0) {
    body = (
      <StateLine className="rail-empty" error>
        {error}
      </StateLine>
    )
  } else if (loading && sources.length === 0) {
    body = <StateLine className="rail-empty">Loading sources…</StateLine>
  } else if (sources.length === 0) {
    body = (
      <button type="button" className="source-tree-note" onClick={onAdd}>
        <span className="status-bead status-bead--warning" aria-hidden="true" />
        <span>Add a source</span>
      </button>
    )
  } else {
    body = (
      <ul className="source-tree">
        {sources.map((source) =>
          source.kind === 'book' ? (
            <BookSourceNode
              key={source.id}
              source={source}
              open={expanded.has(nodeKey(source.id, ''))}
              onToggle={toggle}
            />
          ) : source.kind === 'guide' ? (
            <GuideSourceNode key={source.id} source={source} />
          ) : source.kind === 'file' ? (
            <FileSourceNode
              key={source.id}
              source={source}
              activeRef={activeRef}
              onOpenFile={onOpenFile}
            />
          ) : (
            <SourceNode
              key={source.id}
              source={source}
              expanded={expanded}
              activeRef={activeRef}
              onToggle={toggle}
              onOpenFile={onOpenFile}
            />
          ),
        )}
      </ul>
    )
  }

  return body
}

/**
 * A book (ADR-0013): its row expands to its chapters, and a chapter opens the Reader at its
 * contents page. The chapter being read is highlighted.
 */
function BookSourceNode({
  source,
  open,
  onToggle,
}: {
  source: SourceDto
  open: boolean
  onToggle: (key: string) => void
}) {
  const route = useRoute()
  const chapters = source.book?.chapters ?? []
  const readingChapter =
    route.view === 'book' && route.bookId === source.id
      ? (route.chapter ?? chapters[0]?.id ?? null)
      : null
  return (
    <li className="source-node" data-kind="book">
      <button
        type="button"
        className="source-row"
        aria-expanded={open}
        onClick={() => onToggle(nodeKey(source.id, ''))}
      >
        <ChevronRight size={12} aria-hidden="true" className="tree-chevron" />
        <BookOpen size={14} aria-hidden="true" className="source-row-icon" />
        <span className="sr-only">{sourceKindLabel(source)}: </span>
        <span className="source-row-id source-row-title">{source.book?.title ?? source.id}</span>
        {!open && readingChapter && <span className="book-row-reading" aria-hidden="true" />}
      </button>
      {open && (
        <ul className="tree-list">
          {chapters.length === 0 && (
            <li className="tree-state">
              <StateLine error>Couldn't read this book.</StateLine>
            </li>
          )}
          {chapters.map((chapter) => {
            const label = chapterLabel(chapter.title)
            const active = chapter.id === readingChapter
            return (
              <li key={chapter.id}>
                <button
                  type="button"
                  className="tree-row book-chapter-row"
                  data-active={active ? 'true' : undefined}
                  aria-current={active ? 'page' : undefined}
                  title={chapter.title}
                  onClick={() => {
                    navigate({
                      view: 'book',
                      bookId: source.id,
                      chapter: chapter.id,
                      section: null,
                      at: null,
                    })
                    useLayoutStore.getState().closeRail()
                  }}
                >
                  <span className="mono book-chapter-row-num tabular">
                    {label.number ?? chapter.id}
                  </span>
                  <span className="book-chapter-row-title">{label.title}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

/** A guide is a book, not a folder: its row opens the Reader at its contents (ADR-0008). */
function GuideSourceNode({ source }: { source: SourceDto }) {
  const route = useRoute()
  const reading = route.view === 'read' && route.guideId === source.id
  return (
    <li className="source-node" data-kind="guide">
      <button
        type="button"
        className="source-row source-row--guide"
        data-active={reading ? 'true' : undefined}
        aria-current={reading ? 'page' : undefined}
        onClick={() => {
          navigate({ view: 'read', guideId: source.id, file: null, lines: null })
          useLayoutStore.getState().closeRail()
        }}
      >
        <span className="tree-chevron-space" aria-hidden="true" />
        <BookOpen size={14} aria-hidden="true" className="source-row-icon" />
        <span className="sr-only">{sourceKindLabel(source)}: </span>
        <span className="source-row-id source-row-title">{source.guide?.title ?? source.id}</span>
        <SourceDetail source={source} />
      </button>
    </li>
  )
}

/** An uploaded file is one file: its row opens it, with nothing to expand or watch. */
function FileSourceNode({
  source,
  activeRef,
  onOpenFile,
}: {
  source: SourceDto
  activeRef: string | null
  onOpenFile: (ref: string) => void
}) {
  const ref = fileSourceRef(source)
  const active = ref !== null && ref === activeRef
  return (
    <li className="source-node" data-kind="file">
      <Hint label={`Uploaded copy of ${source.file?.path ?? 'a file'}`} side="right">
        <button
          type="button"
          className="source-row"
          data-active={active ? 'true' : undefined}
          aria-current={active ? 'true' : undefined}
          disabled={ref === null}
          onClick={() => {
            if (ref) onOpenFile(ref)
          }}
        >
          <span className="tree-chevron-space" aria-hidden="true" />
          <FileText size={14} aria-hidden="true" className="source-row-icon" />
          <span className="sr-only">{sourceKindLabel(source)}: </span>
          <span className="mono source-row-id">{source.id}</span>
          <SourceDetail source={source} />
        </button>
      </Hint>
    </li>
  )
}

/** The secondary text; a piece that doesn't fit wraps onto a hidden second line, whole. */
function SourceDetail({ source }: { source: SourceDto }) {
  return (
    <span className="mono source-row-detail tabular">
      {sourceDetailParts(source).map((part) => (
        <span key={part} className="source-row-detail-part">
          {part}{' '}
        </span>
      ))}
    </span>
  )
}

function SourceNode({
  source,
  expanded,
  activeRef,
  onToggle,
  onOpenFile,
}: {
  source: SourceDto
  expanded: ReadonlySet<string>
  activeRef: string | null
  onToggle: (key: string) => void
  onOpenFile: (ref: string) => void
}) {
  const key = nodeKey(source.id, '')
  const open = expanded.has(key)
  const changes = source.git?.changes
  const marks = useMemo(() => changeMarks(changes ?? []), [changes])
  // Refetch open folders when the source's files may have changed.
  const version = `${source.files}|${(changes ?? []).map((c) => `${c.status}${c.path}`).join(',')}`
  const uncommitted = source.git?.uncommitted ?? 0
  const KindIcon = source.kind === 'git' ? GitBranch : Folder
  const watch = source.watching ? 'watcher live' : 'watcher off'

  return (
    <li className="source-node" data-kind={source.kind}>
      <Hint label={`${source.rootPath} · ${watch}`} side="right">
        <button
          type="button"
          className="source-row"
          aria-expanded={open}
          onClick={() => onToggle(key)}
        >
          <ChevronRight size={12} aria-hidden="true" className="tree-chevron" />
          <KindIcon size={14} aria-hidden="true" className="source-row-icon" />
          <span className="sr-only">{sourceKindLabel(source)}: </span>
          <span className="mono source-row-id">{source.id}</span>
          <SourceDetail source={source} />
          {uncommitted > 0 && (
            <span className="mono source-row-changes">
              ±{uncommitted}
              <span className="sr-only"> uncommitted</span>
            </span>
          )}
          <span
            className={
              source.watching
                ? 'status-bead status-bead--success'
                : 'status-bead status-bead--warning'
            }
            aria-hidden="true"
          />
        </button>
      </Hint>
      {open && (
        <DirChildren
          sourceId={source.id}
          dirPath=""
          depth={1}
          version={version}
          marks={marks}
          expanded={expanded}
          activeRef={activeRef}
          onToggle={onToggle}
          onOpenFile={onOpenFile}
        />
      )}
    </li>
  )
}

function DirChildren({
  sourceId,
  dirPath,
  depth,
  version,
  marks,
  expanded,
  activeRef,
  onToggle,
  onOpenFile,
}: {
  sourceId: string
  dirPath: string
  depth: number
  version: string
  marks: ChangeMarks
  expanded: ReadonlySet<string>
  activeRef: string | null
  onToggle: (key: string) => void
  onOpenFile: (ref: string) => void
}) {
  const listRef = dirPath === '' ? `${sourceId}:` : `${sourceId}:${dirPath}/`
  const query = useDirectory(listRef, version)
  const style = { '--depth': depth } as CSSProperties

  if (query.isPending) {
    return (
      <div className="tree-state" style={style}>
        <StateLine>Loading…</StateLine>
      </div>
    )
  }
  if (query.isError) {
    return (
      <div className="tree-state" style={style}>
        <StateLine error>Couldn't list this folder.</StateLine>
      </div>
    )
  }
  const entries = query.data.entries
  if (entries.length === 0) {
    return (
      <div className="tree-state" style={style}>
        <StateLine>Empty folder.</StateLine>
      </div>
    )
  }

  return (
    <ul className="tree-list">
      {entries.map((entry) => (
        <TreeEntry
          key={entry.path}
          entry={entry}
          sourceId={sourceId}
          depth={depth}
          version={version}
          marks={marks}
          expanded={expanded}
          activeRef={activeRef}
          onToggle={onToggle}
          onOpenFile={onOpenFile}
        />
      ))}
    </ul>
  )
}

function TreeEntry({
  entry,
  sourceId,
  depth,
  version,
  marks,
  expanded,
  activeRef,
  onToggle,
  onOpenFile,
}: {
  entry: ListEntryDto
  sourceId: string
  depth: number
  version: string
  marks: ChangeMarks
  expanded: ReadonlySet<string>
  activeRef: string | null
  onToggle: (key: string) => void
  onOpenFile: (ref: string) => void
}) {
  const style = { '--depth': depth } as CSSProperties

  if (entry.kind === 'dir') {
    const key = nodeKey(sourceId, entry.path)
    const open = expanded.has(key)
    const changed = marks.dir(entry.path)
    return (
      <li>
        <button
          type="button"
          className="tree-row"
          style={style}
          aria-expanded={open}
          onClick={() => onToggle(key)}
        >
          <ChevronRight size={12} aria-hidden="true" className="tree-chevron" />
          <span className="tree-row-name mono">{entry.name}</span>
          {changed && (
            <span className="tree-dir-dot" title="Contains changes">
              <span className="sr-only">contains changes</span>
            </span>
          )}
        </button>
        {open && (
          <DirChildren
            sourceId={sourceId}
            dirPath={entry.path}
            depth={depth + 1}
            version={version}
            marks={marks}
            expanded={expanded}
            activeRef={activeRef}
            onToggle={onToggle}
            onOpenFile={onOpenFile}
          />
        )}
      </li>
    )
  }

  const ref = `${sourceId}:${entry.path}`
  const active = ref === activeRef
  const letter = marks.file(entry.path)
  const Icon = isCodeFile(entry.path) ? FileCode2 : FileText
  return (
    <li>
      <button
        type="button"
        className="tree-row tree-row--file"
        style={style}
        data-active={active ? 'true' : undefined}
        data-changed={letter ? 'true' : undefined}
        aria-current={active ? 'true' : undefined}
        onClick={() => onOpenFile(ref)}
      >
        <Icon size={13} aria-hidden="true" className="tree-file-icon" />
        <span className="tree-row-name mono">{entry.name}</span>
        {letter && (
          <span className="tree-change mono" title={changeWord(letter)}>
            {letter}
            <span className="sr-only"> ({changeWord(letter)})</span>
          </span>
        )}
      </button>
    </li>
  )
}
