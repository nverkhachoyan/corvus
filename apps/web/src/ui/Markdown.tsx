import { Check, Copy } from 'lucide-react'
import {
  Children,
  type ComponentPropsWithoutRef,
  createContext,
  Fragment,
  isValidElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { RefChip } from '../features/files/RefChip.tsx'
import { copyToClipboard } from '../lib/clipboard.ts'
import { highlightCode, languageLabel } from '../lib/highlight.ts'
import { isParsedRef, splitRefs } from '../lib/refs.ts'
import { HighlightedHtml } from './HighlightedCode.tsx'

const InsidePreContext = createContext(false)

type MarkdownProps = {
  content: string
  sourceIds: readonly string[]
  activeRef: string | null
  onSelectRef: (ref: string) => void
  /** Extra class on the wrapper, e.g. `markdown--inline` for one-line content. */
  className?: string
  /**
   * Maps a link's href to a ref to open in place, e.g. a relative link in a source file.
   * Null keeps it an ordinary link that opens in a new tab.
   */
  resolveLinkRef?: (href: string) => string | null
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
          refString={segment.ref}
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

function FencedCodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const timeoutRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    }
  }, [])

  const codeInfo = useMemo(() => {
    const childArray = Children.toArray(children)
    const first = childArray[0]
    if (isValidElement<{ className?: string; children?: ReactNode }>(first)) {
      const match = /language-([^\s]+)/.exec(first.props.className ?? '')
      const rawLang = match?.[1] ?? null
      const rawCode = extractPlainText(first.props.children) ?? ''
      const trimmed = rawCode.endsWith('\n') ? rawCode.slice(0, -1) : rawCode
      return { rawLang, code: trimmed }
    }
    const rawCode = extractPlainText(children) ?? ''
    const trimmed = rawCode.endsWith('\n') ? rawCode.slice(0, -1) : rawCode
    return { rawLang: null, code: trimmed }
  }, [children])

  const highlightedHtml = useMemo(
    () => highlightCode(codeInfo.code, codeInfo.rawLang),
    [codeInfo.code, codeInfo.rawLang],
  )
  const badge = languageLabel(codeInfo.rawLang)
  const lineCount = codeInfo.code ? codeInfo.code.split('\n').length : 0

  async function handleCopy(): Promise<void> {
    const ok = await copyToClipboard(codeInfo.code)
    if (!ok) return
    setCopied(true)
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    timeoutRef.current = window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="code-block">
      <div className="code-block-head mono">
        <span className="code-block-lang">{badge ?? 'CODE'}</span>
        {lineCount > 5 && <span className="code-block-lines tabular">{lineCount} lines</span>}
        <button
          type="button"
          className="code-block-copy"
          onClick={() => void handleCopy()}
          aria-label={copied ? 'Code copied' : 'Copy code block'}
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="code-block-pre">
        <code>
          <HighlightedHtml html={highlightedHtml} />
        </code>
      </pre>
    </div>
  )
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
            refString={segments[0].ref}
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

export function Markdown({
  content,
  sourceIds,
  activeRef,
  onSelectRef,
  className,
  resolveLinkRef,
}: MarkdownProps) {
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
      pre({ children }) {
        return (
          <InsidePreContext.Provider value={true}>
            <FencedCodeBlock>{children}</FencedCodeBlock>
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
        const linkRef = href && resolveLinkRef ? resolveLinkRef(href) : null
        if (linkRef) {
          return (
            <a
              href={href}
              {...rest}
              onClick={(event) => {
                event.preventDefault()
                onSelectRef(linkRef)
              }}
            >
              {transformChildren(children, sourceIds, activeRef, onSelectRef)}
            </a>
          )
        }
        return (
          <a href={href} target="_blank" rel="noreferrer" {...rest}>
            {transformChildren(children, sourceIds, activeRef, onSelectRef)}
          </a>
        )
      },
    }
  }, [sourceIds, activeRef, onSelectRef, resolveLinkRef])

  return (
    <div className={className ? `markdown ${className}` : 'markdown'}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
