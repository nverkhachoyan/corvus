import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { CORVUS_ROOT } from './build.ts'

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url))

const RECORDER = `import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
const urls = []
registerHooks({ load(url, context, nextLoad) { urls.push(url); return nextLoad(url, context) } })
process.on('exit', () => writeFileSync(process.env.CORVUS_TEST_LOADED_MODULES, JSON.stringify(urls)))
`

type Loaded = { own: string[]; packages: string[] }

function packageName(path: string): string {
  const [scope = '', name = ''] = path.split('node_modules/').at(-1)?.split('/') ?? []
  return scope.startsWith('@') ? `${scope}/${name}` : scope
}

async function loadedBy(args: string[]): Promise<Loaded> {
  const dir = await tempDir('corvus-cli-startup-')
  const recorder = join(dir, 'record.mjs')
  const out = join(dir, 'loaded.json')
  await writeFile(recorder, RECORDER)
  const run = promisify(execFile)(
    process.execPath,
    ['--import', pathToFileURL(recorder).href, CLI, ...args],
    {
      env: {
        PATH: process.env.PATH ?? '',
        CORVUS_DATA_DIR: join(dir, 'data'),
        CORVUS_TEST_LOADED_MODULES: out,
        NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
      },
    },
  )
  run.child.stdin?.end()
  await run

  const urls: unknown = JSON.parse(await readFile(out, 'utf8'))
  if (!Array.isArray(urls)) throw new Error('recorder wrote no list')
  const files = urls
    .filter((url): url is string => typeof url === 'string' && url.startsWith('file:'))
    .map((url) => fileURLToPath(url))
  return {
    own: files
      .filter((path) => !path.includes('node_modules'))
      .map((path) => relative(CORVUS_ROOT, path)),
    packages: [...new Set(files.filter((path) => path.includes('node_modules')).map(packageName))],
  }
}

const commandModules = (loaded: Loaded) =>
  loaded.own.filter((path) => path.startsWith('apps/server/src/cli/'))

const WEB_SERVER_AND_PROVIDERS = (loaded: Loaded) => [
  ...loaded.own.filter(
    (path) => path.startsWith('apps/server/src/http/') || path.startsWith('packages/provider-'),
  ),
  ...loaded.packages.filter((name) => name === 'hono' || name.startsWith('@hono/')),
]

describe('CLI startup', () => {
  it('answers --version without loading any command module', async () => {
    const loaded = await loadedBy(['--version'])
    expect(loaded.own).toContain('apps/server/src/cli.ts')
    expect(commandModules(loaded)).toEqual(['apps/server/src/cli/args.ts'])
    expect(WEB_SERVER_AND_PROVIDERS(loaded)).toEqual([])
    expect(loaded.packages).not.toContain('@modelcontextprotocol/sdk')
  }, 30_000)

  it('starts corvus mcp, spawned for every agent turn, without the web server or providers', async () => {
    const loaded = await loadedBy(['mcp'])
    expect(loaded.own).toContain('apps/server/src/mcp/server.ts')
    expect(commandModules(loaded)).toEqual([
      'apps/server/src/cli/args.ts',
      'apps/server/src/cli/mcp.ts',
    ])
    expect(WEB_SERVER_AND_PROVIDERS(loaded)).toEqual([])
  }, 30_000)
})
