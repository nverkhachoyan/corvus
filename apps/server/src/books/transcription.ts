import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { type ExtractedFlag, parseFlagsFile } from './flags.ts'

/** The transcription folder's layout: `chapters/NN-*.md` and `assets/chNN/`. */
export type Transcription = {
  chapterFile: string
  text: string
  bytes: Buffer
  figures: { name: string; data: Buffer }[]
  /** From a PDF extraction: the chapter's flags and the page images they name. */
  flags?: ExtractedFlag[]
  pageImages?: { name: string; data: Buffer }[]
}

/** The chapter files of a transcription folder, or a plain error when there's no such folder. */
export async function readChaptersDir(folder: string): Promise<string[]> {
  try {
    return await readdir(join(folder, 'chapters'))
  } catch (err) {
    if (
      err instanceof Error &&
      'code' in err &&
      (err.code === 'ENOENT' || err.code === 'ENOTDIR')
    ) {
      throw new Error(
        `No transcription folder at ${folder} (expected ${join(folder, 'chapters')}/NN-*.md)`,
      )
    }
    throw err
  }
}

export async function readTranscription(folder: string, chapter: string): Promise<Transcription> {
  const chaptersDir = join(folder, 'chapters')
  const names = (await readChaptersDir(folder)).filter(
    (n) => n.startsWith(`${chapter}-`) && n.endsWith('.md'),
  )
  if (names.length !== 1 || !names[0]) {
    throw new Error(
      names.length === 0
        ? `No chapter ${chapter} in ${chaptersDir}`
        : `More than one chapter ${chapter} in ${chaptersDir}: ${names.join(', ')}`,
    )
  }
  const chapterFile = names[0]
  const bytes = await readFile(join(chaptersDir, chapterFile))
  const text = bytes.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error(`${chapterFile} isn't valid UTF-8`)

  const figures: { name: string; data: Buffer }[] = []
  const assetsDir = join(folder, 'assets', `ch${chapter}`)
  let assetNames: string[] = []
  try {
    assetNames = (await readdir(assetsDir)).sort()
  } catch {
    assetNames = []
  }
  for (const name of assetNames) {
    if (name.startsWith('.')) continue
    const path = join(assetsDir, name)
    if (!(await stat(path)).isFile()) continue
    figures.push({ name, data: await readFile(path) })
  }

  let flags: ExtractedFlag[] = []
  try {
    flags = parseFlagsFile(await readFile(join(folder, 'flags.json'), 'utf8'))
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
      throw new Error(`flags.json: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  flags = flags.filter((f) => f.chapter === chapter)
  const pageImages: { name: string; data: Buffer }[] = []
  for (const image of new Set(flags.map((f) => f.image))) {
    pageImages.push({
      name: image.slice('flags/'.length),
      data: await readFile(join(folder, image)),
    })
  }
  return { chapterFile, text, bytes, figures, flags, pageImages }
}
