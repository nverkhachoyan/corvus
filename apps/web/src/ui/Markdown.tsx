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
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown'
import remarkDirective from 'remark-directive'
import remarkGfm from 'remark-gfm'
import { ExplorerMount } from '../features/explorers/ExplorerMount.tsx'
import { RefChip } from '../features/files/RefChip.tsx'
import { remarkBook } from '../features/reader/book.logic.ts'
import { copyToClipboard } from '../lib/clipboard.ts'
import { highlightCode, languageLabel } from '../lib/highlight.ts'
import { isParsedRef, splitRefs } from '../lib/refs.ts'
import { GuideOption, GuidePredict } from './GuidePredict.tsx'
import {
  explorerBlockParams,
  headingSlug,
  remarkGuideBlocks,
  remarkLineAnchors,
} from './guideBlocks.logic.ts'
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
  /** Render a guide's blocks (checks, predictions, callouts…; ADR-0008). Only for guide files. */
  guideBlocks?: boolean
  /** Render a book section (ADR-0013): markers hidden, page numbers, figures, anchors. */
  book?: BookOptions
}

export type BookOptions = {
  /** A block left out, by id: the section's heading, shown as the page title. */
  skipBlock: string | null
  /** A figure's `src` as the URL to load it from. */
  resolveImage: (src: string) => string | null
  /** An `#anchor` link that isn't on this page; true when it was handled. */
  onAnchorLink: (anchor: string) => boolean
  /** Blocks with asides (ADR-0013), and what to show under each. */
  asideBlocks: ReadonlySet<string>
  renderAsides: (block: string) => ReactNode
}

/** The ref a link's href names, when it is one: `[p. 259](sysprog:book.md#L10-40)`. */
function hrefRef(href: string, sourceIds: readonly string[]): string | null {
  const segments = splitRefs(href.trim(), sourceIds)
  const only = segments.length === 1 ? segments[0] : undefined
  return only !== undefined && isParsedRef(only) ? only.ref : null
}

/** A heading's anchor, so in-page links (`#where-did-my-terabyte-go`) can find it. */
function anchorFor(children: ReactNode): string | undefined {
  const plain = extractPlainText(children)
  return plain ? headingSlug(plain) : undefined
}

/** Scrolls to a heading in the same Markdown view; the app's own routes live in the hash. */
function scrollToAnchor(from: HTMLElement, slug: string): boolean {
  const target = from
    .closest('.markdown')
    ?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(slug)}"]`)
  if (!target) return false
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' })
  return true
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
      <div className="code-block-head">
        {badge && <span className="code-block-lang">{badge}</span>}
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

const PLAIN_PLUGINS = [remarkGfm]
const GUIDE_PLUGINS = [remarkGfm, remarkDirective, remarkLineAnchors, remarkGuideBlocks]

export function Markdown({
  content,
  sourceIds,
  activeRef,
  onSelectRef,
  className,
  resolveLinkRef,
  guideBlocks = false,
  book,
}: MarkdownProps) {
  const skipBlock = book?.skipBlock ?? null
  const asideBlocks = book?.asideBlocks
  const isBook = book !== undefined
  const plugins = useMemo(
    () =>
      isBook
        ? [remarkGfm, remarkLineAnchors, () => remarkBook({ skipBlock, asideBlocks })]
        : guideBlocks
          ? GUIDE_PLUGINS
          : PLAIN_PLUGINS,
    [isBook, guideBlocks, skipBlock, asideBlocks],
  )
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
      h1: ({ children, node: _node, ...rest }) => (
        <h1 {...rest} data-anchor={anchorFor(children)}>
          {children}
        </h1>
      ),
      h2: ({ children, node: _node, ...rest }) => (
        <h2 {...rest} data-anchor={anchorFor(children)}>
          {children}
        </h2>
      ),
      h3: ({ children, node: _node, ...rest }) => (
        <h3 {...rest} data-anchor={anchorFor(children)}>
          {children}
        </h3>
      ),
      h4: ({ children, node: _node, ...rest }) => (
        <h4 {...rest} data-anchor={anchorFor(children)}>
          {children}
        </h4>
      ),
      div({ node, children, ...rest }) {
        const asides = node?.properties?.dataAsides
        if (typeof asides === 'string' && book) return book.renderAsides(asides)
        const block = node?.properties?.dataBlock
        if (block === 'predict') return <GuidePredict>{children}</GuidePredict>
        if (block === 'explorer') {
          const name = node?.properties?.dataName
          const line = node?.properties?.dataLine
          return (
            <ExplorerMount
              name={typeof name === 'string' ? name : ''}
              line={typeof line === 'number' ? line : undefined}
              preset={explorerBlockParams(node?.properties?.dataParams)}
              title={Children.count(children) > 0 ? children : null}
            />
          )
        }
        if (block === 'option') {
          const index = Number(node?.properties?.dataIndex ?? 0)
          const correct = node?.properties?.dataCorrect === true
          return (
            <GuideOption index={index} correct={correct}>
              {children}
            </GuideOption>
          )
        }
        return <div {...rest}>{children}</div>
      },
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
      img({ src, alt, node: _node, ...rest }) {
        const resolved = typeof src === 'string' && book ? book.resolveImage(src) : null
        return (
          <img
            {...rest}
            src={resolved ?? (typeof src === 'string' ? src : undefined)}
            alt={alt ?? ''}
            loading="lazy"
          />
        )
      },
      table({ children, ...rest }) {
        return (
          <div className="markdown-table-wrap">
            <table {...rest}>{children}</table>
          </div>
        )
      },
      a({ href, children, node: _node, ...rest }) {
        const citedRef = href ? hrefRef(href, sourceIds) : null
        if (citedRef) {
          return (
            <RefChip
              refString={citedRef}
              label={extractPlainText(children) ?? undefined}
              active={activeRef === citedRef}
              onSelect={onSelectRef}
            />
          )
        }
        if (href?.startsWith('#') && href.length > 1) {
          const slug = decodeURIComponent(href.slice(1))
          return (
            <a
              href={href}
              {...rest}
              onClick={(event) => {
                event.preventDefault()
                if (!scrollToAnchor(event.currentTarget, slug)) book?.onAnchorLink(slug)
              }}
            >
              {transformChildren(children, sourceIds, activeRef, onSelectRef)}
            </a>
          )
        }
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
  }, [sourceIds, activeRef, onSelectRef, resolveLinkRef, book])

  return (
    <div className={className ? `markdown ${className}` : 'markdown'}>
      <ReactMarkdown
        remarkPlugins={plugins}
        components={components}
        urlTransform={(url) => (hrefRef(url, sourceIds) ? url : defaultUrlTransform(url))}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
