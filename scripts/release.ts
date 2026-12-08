import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url))
const PACKAGE_JSON_PATH = fileURLToPath(new URL('../package.json', import.meta.url))

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT_DIR, encoding: 'utf8' }).trim()
}

function gitRun(args: string[]): void {
  execFileSync('git', args, { cwd: ROOT_DIR, stdio: 'inherit' })
}

function tagExists(tag: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], {
      cwd: ROOT_DIR,
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

function parseArgs(argv: string[]): { version: string; dryRun: boolean } {
  let rawVersion: string | undefined
  let dryRun = false
  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '-h' || arg === '--help') {
      console.log('Usage: pnpm release <version> [--dry-run]')
      console.log('Example: pnpm release 0.1.0')
      process.exit(0)
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else if (rawVersion === undefined) {
      rawVersion = arg
    } else {
      throw new Error(`Unexpected argument: ${arg}`)
    }
  }
  if (!rawVersion) {
    throw new Error('Usage: pnpm release <version> [--dry-run]')
  }
  const version = rawVersion.startsWith('v') ? rawVersion.slice(1) : rawVersion
  if (!SEMVER_RE.test(version)) {
    throw new Error(`Invalid semver version: ${rawVersion} (expected e.g. 0.1.0 or 0.1.0-beta.1)`)
  }
  return { version, dryRun }
}

function readCurrentVersion(rawPackageJson: string): string {
  const parsed: unknown = JSON.parse(rawPackageJson)
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string'
  ) {
    return parsed.version
  }
  throw new Error('package.json is missing a string "version" field')
}

function replaceVersion(rawPackageJson: string, nextVersion: string): string {
  const updated = rawPackageJson.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${nextVersion}"`)
  if (updated === rawPackageJson) {
    throw new Error('Failed to update "version" in package.json')
  }
  return updated
}

function main(): void {
  const { version, dryRun } = parseArgs(process.argv.slice(2))
  const tag = `v${version}`

  const status = git(['status', '--porcelain'])
  if (status !== '') {
    throw new Error('Working tree is not clean. Commit or stash your changes first.')
  }

  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== 'main') {
    throw new Error(`Releases must be cut from main (currently on ${branch}).`)
  }

  git(['fetch', 'origin', 'main', '--tags', '--quiet'])
  const localHead = git(['rev-parse', 'HEAD'])
  const remoteHead = git(['rev-parse', 'origin/main'])
  if (localHead !== remoteHead) {
    throw new Error('Local main is not in sync with origin/main. Pull or push first.')
  }

  if (tagExists(tag)) {
    throw new Error(`Tag ${tag} already exists.`)
  }

  const rawPackageJson = readFileSync(PACKAGE_JSON_PATH, 'utf8')
  const currentVersion = readCurrentVersion(rawPackageJson)
  if (currentVersion === version) {
    throw new Error(`package.json is already at version ${version}.`)
  }

  const updatedPackageJson = replaceVersion(rawPackageJson, version)

  if (dryRun) {
    console.log(`[dry-run] Would bump package.json: ${currentVersion} -> ${version}`)
    console.log(`[dry-run] Would commit: chore(release): ${tag}`)
    console.log(`[dry-run] Would create annotated tag: ${tag}`)
    console.log(`[dry-run] Would push: origin main ${tag}`)
    return
  }

  writeFileSync(PACKAGE_JSON_PATH, updatedPackageJson, 'utf8')
  gitRun(['add', 'package.json'])
  gitRun(['commit', '-m', `chore(release): ${tag}`])
  gitRun(['tag', '-a', tag, '-m', `Corvus ${tag}`])
  gitRun(['push', 'origin', 'main', tag])

  console.log(`\nPushed ${tag}. GitHub Actions will verify and publish the release.`)
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
}
