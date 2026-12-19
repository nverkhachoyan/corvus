import type { ListDto } from '@corvus/shared/sources'
import { FileCode2, FileText, Folder, Search } from 'lucide-react'
import { useMemo } from 'react'
import { languageFromPath } from '../../lib/highlight.ts'
import { includesFolded } from '../../lib/textMatch.ts'
import { StateLine } from '../../ui/StateLine.tsx'

function formatBytes(size?: number): string {
  if (size === undefined) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export function isCodeFile(path: string): boolean {
  const lang = languageFromPath(path)
  return lang !== null && lang !== 'markdown' && lang !== 'plaintext'
}

export function DirListing({
  sourceId,
  dirList,
  activePath,
  filter,
  onFilterChange,
  onSelectRef,
}: {
  sourceId: string
  dirList: ListDto
  activePath: string | null
  filter: string
  onFilterChange: (value: string) => void
  onSelectRef: (ref: string) => void
}) {
  const filteredEntries = useMemo(() => {
    const needle = filter.trim()
    if (!needle) return dirList.entries
    return dirList.entries.filter((entry) => includesFolded(entry.name, needle))
  }, [dirList, filter])

  return (
    <div className="dir-browser">
      <div className="dir-browser-search">
        <Search size={13} aria-hidden="true" className="dir-browser-search-icon" />
        <input
          type="search"
          className="dir-browser-input"
          placeholder="Filter files in this folder…"
          aria-label="Filter files in this folder"
          value={filter}
          onChange={(e) => onFilterChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && filter) {
              e.preventDefault()
              e.stopPropagation()
              onFilterChange('')
            }
          }}
        />
      </div>
      {filteredEntries.length === 0 ? (
        <StateLine className="panel-state">
          {dirList.entries.length === 0 ? 'Empty folder.' : 'No matching files.'}
        </StateLine>
      ) : (
        <ul className="dir-list" aria-label="Directory contents">
          {filteredEntries.map((entry) => {
            const targetRef =
              entry.kind === 'dir' ? `${sourceId}:${entry.path}/` : `${sourceId}:${entry.path}`
            const Icon =
              entry.kind === 'dir' ? Folder : isCodeFile(entry.path) ? FileCode2 : FileText
            const isActive = targetRef === activePath
            return (
              <li key={entry.path}>
                <button
                  type="button"
                  className={isActive ? 'dir-entry dir-entry--active' : 'dir-entry'}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => onSelectRef(targetRef)}
                >
                  <Icon
                    size={14}
                    aria-hidden="true"
                    className={
                      entry.kind === 'dir' ? 'dir-entry-icon dir-entry-icon--dir' : 'dir-entry-icon'
                    }
                  />
                  <span className="dir-entry-name mono">
                    {entry.name}
                    {entry.kind === 'dir' ? '/' : ''}
                  </span>
                  {entry.kind === 'file' && entry.size !== undefined && (
                    <span className="dir-entry-size tabular">{formatBytes(entry.size)}</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
