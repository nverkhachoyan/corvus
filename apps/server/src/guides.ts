/**
 * Adding a guide Corvus keeps (ADR-0008) from a prepared folder of Markdown sections. Nothing is
 * written unless every source ref the guide cites resolves, every link between its own sections
 * names one of its files and every explorer it places is in the catalog (ADR-0012). The same
 * checks will gate guides Corvus writes itself.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { GuideDto } from '@corvus/shared'
import { checkExplorerPreset } from '@corvus/shared/explorers'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { checkCitations } from './generators/citations.ts'
import { type IndexStats, indexSource } from './index/index.ts'
import { addSource, getSource, listSources, loadSource } from './registry.ts'
import { checkGuideFiles, type GuideFile, type Source, writeGuide } from './sources/index.ts'

/** The guide's metadata file: its title, sections in reading order, and their front matter. */
export const GUIDE_META_FILE = 'guide.yaml'

const outsideSourceSchema = z.object({
  id: z.string().min(1),
  short: z.string().min(1),
  title: z.string().min(1),
  url: z.url(),
  by: z.string().nullish(),
  usedFor: z.string().nullish(),
})

const sectionSchema = z.object({
  file: z.string().regex(/\.md$/, 'a section file is a .md file'),
  title: z.string().min(1),
  description: z.string().nullish(),
  pages: z.union([z.string(), z.number()]).nullish(),
  status: z.enum(['draft', 'reviewed']).default('draft'),
  objectives: z.array(z.string()).default([]),
  sources: z.array(outsideSourceSchema).default([]),
})

export const guideMetaSchema = z.object({
  title: z.string().min(1),
  summary: z.string().nullish(),
  book: z
    .object({
      source: z.string().min(1),
      path: z.string().min(1),
      pages: z.union([z.string(), z.number()]).nullish(),
    })
    .nullish(),
  origin: z.object({ kind: z.string().min(1), site: z.url().nullish() }).nullish(),
  sections: z.array(sectionSchema).min(1),
})

export type GuideMeta = z.infer<typeof guideMetaSchema>

/** Parses `guide.yaml`, or throws with the first problem in it. */
export function parseGuideMeta(text: string): GuideMeta {
  let value: unknown
  try {
    value = parseYaml(text)
  } catch (err) {
    throw new Error(`${GUIDE_META_FILE}: ${err instanceof Error ? err.message : String(err)}`)
  }
  const result = guideMetaSchema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(
      `${GUIDE_META_FILE}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'invalid'}`.trim(),
    )
  }
  return result.data
}

const pagesText = (pages: string | number | null | undefined): string | null =>
  pages === null || pages === undefined ? null : String(pages)

/** A guide source as the reader sees it, read from its `guide.yaml`. */
export async function readGuide(source: Source): Promise<GuideDto> {
  const meta = parseGuideMeta(await source.read(GUIDE_META_FILE))
  return {
    id: source.id,
    title: meta.title,
    summary: meta.summary ?? null,
    book: meta.book
      ? { ref: `${meta.book.source}:${meta.book.path}`, pages: pagesText(meta.book.pages) }
      : null,
    origin: meta.origin ? { kind: meta.origin.kind, site: meta.origin.site ?? null } : null,
    sections: meta.sections.map((s) => ({
      file: s.file,
      title: s.title,
      description: s.description ?? null,
      pages: pagesText(s.pages),
      status: s.status,
      objectives: s.objectives,
      sources: s.sources.map((o) => ({ ...o, by: o.by ?? null, usedFor: o.usedFor ?? null })),
    })),
  }
}

/** Problems with a guide's metadata against its files; empty when it describes them. */
function checkGuideMeta(files: readonly GuideFile[]): string[] {
  const metaFile = files.find((f) => f.name === GUIDE_META_FILE)
  if (!metaFile) return [`A guide needs a ${GUIDE_META_FILE} listing its sections`]
  let meta: GuideMeta
  try {
    meta = parseGuideMeta(metaFile.text)
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)]
  }
  const names = new Set(files.map((f) => f.name))
  return meta.sections
    .filter((s) => !names.has(s.file))
    .map((s) => `${GUIDE_META_FILE}: section ${s.file} isn't in the guide`)
}

export type AddGuideResult = {
  id: string
  root: string
  files: number
  /** Distinct source refs the guide cites, all checked. */
  refs: number
  replaced: boolean
  index: IndexStats
}

/** Markdown link targets: `[label](target)`, without a title part. */
const LINK_TARGET = /\]\(([^)\s]+)\)/g
/** A scheme such as `https:` or `mailto:`, which no source id can be confused with here. */
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/**
 * The source refs and the guide-relative links in a section's Markdown. A target counts as a
 * ref when it starts with a registered source id and a colon.
 */
export function guideLinks(
  text: string,
  sourceIds: ReadonlySet<string>,
): { refs: string[]; relative: string[] } {
  const refs: string[] = []
  const relative: string[] = []
  for (const match of text.matchAll(LINK_TARGET)) {
    const target = match[1]
    if (!target || URL_SCHEME.test(target) || target.startsWith('mailto:')) continue
    if (target.startsWith('#')) continue
    const colon = target.indexOf(':')
    if (colon > 0 && sourceIds.has(target.slice(0, colon))) {
      refs.push(target)
      continue
    }
    if (colon === -1) relative.push(target.split('#')[0] ?? target)
  }
  return { refs, relative }
}

/** An `explorer` leaf directive on a line of its own: `::explorer[Title]{name=… key=value}`. */
const EXPLORER_BLOCK = /^ {0,3}::explorer(?:\[[^\]\n]*\])?(?:\{([^}\n]*)\})?\s*$/
/** One `key=value` attribute; values may be quoted. `#id` and `.class` shorthands aren't used. */
const ATTRIBUTE = /([A-Za-z_][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s"'}]+))/g

/** The attributes of each `explorer` block in a section, skipping fenced code. */
export function explorerBlocks(
  text: string,
): { line: number; attributes: Record<string, string> }[] {
  const blocks: { line: number; attributes: Record<string, string> }[] = []
  let fence: string | null = null
  text.split('\n').forEach((line, i) => {
    const run = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (run) {
      if (fence === null) fence = run
      else if (run[0] === fence[0] && run.length >= fence.length) fence = null
      return
    }
    if (fence !== null) return
    const match = EXPLORER_BLOCK.exec(line)
    if (!match) return
    const attributes: Record<string, string> = {}
    for (const a of (match[1] ?? '').matchAll(ATTRIBUTE)) {
      if (a[1]) attributes[a[1]] = a[2] ?? a[3] ?? a[4] ?? ''
    }
    blocks.push({ line: i + 1, attributes })
  })
  return blocks
}

/** Problems with the explorers a guide places (ADR-0012); empty when the catalog has them all. */
export function checkGuideExplorers(files: readonly GuideFile[]): string[] {
  const errors: string[] = []
  for (const file of files) {
    if (!file.name.endsWith('.md')) continue
    for (const block of explorerBlocks(file.text)) {
      const { name, ...preset } = block.attributes
      for (const problem of checkExplorerPreset(name, preset)) {
        errors.push(`${file.name}:${block.line}: ${problem}`)
      }
    }
  }
  return errors
}

export async function readGuideFolder(folder: string): Promise<GuideFile[]> {
  const files: GuideFile[] = []
  for (const name of (await readdir(folder)).sort()) {
    if (name.startsWith('.')) continue
    const path = join(folder, name)
    if (!(await stat(path)).isFile()) {
      throw new Error(`Guides are flat folders of files; found a folder: ${name}`)
    }
    files.push({ name, text: await readFile(path, 'utf8') })
  }
  return files
}

/** Problems with a guide's links, one per line; empty when every link resolves. */
export async function checkGuideLinks(
  db: DatabaseSync,
  notebookId: string,
  files: readonly GuideFile[],
): Promise<{ errors: string[]; refs: number }> {
  // A guide cites the material of its own notebook (ADR-0010).
  const sources = listSources(db, notebookId)
  const sourceIds = new Set(sources.map((s) => s.id))
  const names = new Set(files.map((f) => f.name))
  const errors: string[] = []
  const refs = new Set<string>()
  for (const file of files) {
    if (!file.name.endsWith('.md')) continue
    const links = guideLinks(file.text, sourceIds)
    for (const ref of links.refs) refs.add(ref)
    for (const target of links.relative) {
      if (target !== '' && !names.has(decodeURI(target))) {
        errors.push(`${file.name}: links to ${target}, which isn't in the guide`)
      }
    }
  }
  const check = await checkCitations([...refs], (id) =>
    sourceIds.has(id) ? loadSource(db, id) : Promise.reject(new Error(`Unknown source: ${id}`)),
  )
  errors.push(...check.errors)
  return { errors, refs: refs.size }
}

/**
 * Checks a prepared guide folder, copies it into `guidesDir` and registers or refreshes the
 * guide source. `replace` swaps in a new version of an existing guide.
 */
export async function addGuide(
  db: DatabaseSync,
  input: { id: string; notebookId: string; folder: string; guidesDir: string; replace?: boolean },
): Promise<AddGuideResult> {
  const existing = getSource(db, input.id)
  if (existing && existing.notebookId !== input.notebookId) {
    throw new Error(`Source id ${input.id} is already used in notebook ${existing.notebookId}`)
  }
  if (existing && existing.kind !== 'guide') {
    throw new Error(`Source ${input.id} exists and isn't a guide`)
  }
  if (existing && !input.replace) {
    throw new Error(`Guide already exists: ${input.id} (use --replace to update it)`)
  }

  const files = await readGuideFolder(input.folder)
  const fileErrors = checkGuideFiles(files)
  const metaErrors = checkGuideMeta(files)
  const links = await checkGuideLinks(db, input.notebookId, files)
  const errors = [...fileErrors, ...metaErrors, ...checkGuideExplorers(files), ...links.errors]
  if (errors.length > 0) throw new Error(errors.join('\n'))

  const root = await writeGuide(input.guidesDir, input.id, files, { replace: input.replace })
  const source = existing
    ? await loadSource(db, input.id)
    : await addSource(db, {
        id: input.id,
        notebookId: input.notebookId,
        kind: 'guide',
        rootPath: root,
      })
  const index = await indexSource(db, source)
  return {
    id: input.id,
    root,
    files: files.length,
    refs: links.refs,
    replaced: existing !== null,
    index,
  }
}
