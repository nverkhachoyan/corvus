import { FileText } from 'lucide-react'
import {
  Children,
  type ComponentPropsWithoutRef,
  createContext,
  Fragment,
  isValidElement,
  type ReactNode,
  useContext,
  useMemo,
} from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isParsedRef, type ParsedRef, shortRefLabel, splitRefs } from '../lib/refs.ts'

const InsidePreContext = createContext(false)

type MarkdownProps = {
  content: string
  sourceIds: readonly string[]
  activeRef: string | null
  onSelectRef: (ref: string) => void
  /** Extra class on the wrapper, e.g. `markdown--inline` for one-line content. */
  className?: string
}

type RefChipProps = {
  parsed: ParsedRef
  active: boolean
  onSelect: (ref: string) => void
}

function RefChip({ parsed, active, onSelect }: RefChipProps) {
  return (
    <button
      type="button"
      className={active ? 'ref-chip ref-chip--active' : 'ref-chip'}
      onClick={() => onSelect(parsed.ref)}
      title={parsed.ref}
      aria-label={`Open ${parsed.ref}`}
    >
      <FileText size={11} aria-hidden="true" className="ref-chip-icon" />
      <span className="ref-chip-text">{shortRefLabel(parsed.ref)}</span>
    </button>
  )
}

function renderTextWithRefs(
  text: string,
  sourceIds: readonly string[],
  activeRef: string | null,
  onSelectRef: (ref: string) => void,
): ReactNode {
  const segments = splitRefs(text, sourceIds)
  if (segments.length === 1 && typeof segments[0] === 'string') {
    return text
  }

  let offset = 0
  return segments.map((segment) => {
    const pos = offset
    if (isParsedRef(segment)) {
      offset += segment.ref.length
      return (
        <RefChip
          key={`${segment.ref}@${pos}`}
          parsed={segment}
          active={activeRef === segment.ref}
          onSelect={onSelectRef}
        />
      )
    }
    offset += segment.length
    return <Fragment key={`txt@${pos}`}>{segment}</Fragment>
  })
}

function transformChildren(
  children: ReactNode,
  sourceIds: readonly string[],
  activeRef: string | null,
  onSelectRef: (ref: string) => void,
): ReactNode {
  if (sourceIds.length === 0) return children

  return Children.map(children, (child) => {
    if (typeof child === 'string') {
      return renderTextWithRefs(child, sourceIds, activeRef, onSelectRef)
    }
    return child
  })
}

function extractPlainText(node: ReactNode): string | null {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) {
    let acc = ''
    for (const item of node) {
      const text = extractPlainText(item)
      if (text === null) return null
      acc += text
    }
    return acc
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children)
  }
  return null
}

function CodeBlockAwareCode({
  children,
  className,
  sourceIds,
  activeRef,
  onSelectRef,
  ...rest
}: ComponentPropsWithoutRef<'code'> & {
  sourceIds: readonly string[]
  activeRef: string | null
  onSelectRef: (ref: string) => void
}) {
  const inPre = useContext(InsidePreContext)

  if (!inPre && sourceIds.length > 0) {
    const raw = extractPlainText(children)
    if (raw !== null) {
      const trimmed = raw.trim()
      const segments = splitRefs(trimmed, sourceIds)
      if (segments.length === 1 && segments[0] !== undefined && isParsedRef(segments[0])) {
        return (
          <RefChip
            parsed={segments[0]}
            active={activeRef === segments[0].ref}
            onSelect={onSelectRef}
          />
        )
      }
      if (segments.some(isParsedRef)) {
        return (
          <code className={className} {...rest}>
            {renderTextWithRefs(raw, sourceIds, activeRef, onSelectRef)}
          </code>
        )
      }
    }
  }

  return (
    <code className={className} {...rest}>
      {children}
    </code>
  )
}

export function Markdown({ content, sourceIds, activeRef, onSelectRef, className }: MarkdownProps) {
  const components = useMemo<Components>(() => {
    const wrap =
      <Tag extends 'p' | 'li' | 'td' | 'th' | 'blockquote' | 'em' | 'strong' | 'del'>(tag: Tag) =>
      ({ children, ...rest }: ComponentPropsWithoutRef<Tag>) => {
        const Element = tag as 'p'
        return (
          <Element {...(rest as ComponentPropsWithoutRef<'p'>)}>
            {transformChildren(children, sourceIds, activeRef, onSelectRef)}
          </Element>
        )
      }

    return {
      pre({ children, ...rest }) {
        return (
          <InsidePreContext.Provider value={true}>
            <pre {...rest}>{children}</pre>
          </InsidePreContext.Provider>
        )
      },
      code(props) {
        return (
          <CodeBlockAwareCode
            {...props}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        )
      },
      p: wrap('p'),
      li: wrap('li'),
      td: wrap('td'),
      th: wrap('th'),
      blockquote: wrap('blockquote'),
      em: wrap('em'),
      strong: wrap('strong'),
      del: wrap('del'),
      table({ children, ...rest }) {
        return (
          <div className="markdown-table-wrap">
            <table {...rest}>{children}</table>
          </div>
        )
      },
      a({ href, children, ...rest }) {
        return (
          <a href={href} target="_blank" rel="noreferrer" {...rest}>
            {transformChildren(children, sourceIds, activeRef, onSelectRef)}
          </a>
        )
      },
    }
  }, [sourceIds, activeRef, onSelectRef])

  return (
    <div className={className ? `markdown ${className}` : 'markdown'}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
