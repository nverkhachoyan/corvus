import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../../../scripts/deploy/pull-deploy.sh', import.meta.url))
const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url))
const MIGRATED = 9999

// The script runs for real against a local origin; systemctl, curl and pnpm are stand-ins that
// log their calls. A commit holding `migrate` bumps the schema when its "service" starts, one
// holding `unhealthy` never answers the health check, and `kill-at-build` holding N SIGKILLs
// the script at its Nth `pnpm build`.
const TOOLS: Record<string, string> = {
  systemctl: `echo "systemctl $*" >>"$FAKE_DIR/calls"
case $2 in
  stop) rm -f "$FAKE_DIR/running" ;;
  start | restart)
    if [[ -f migrate ]]; then
      node -e 'new (require("node:sqlite").DatabaseSync)(process.argv[1]).exec("PRAGMA user_version = ${MIGRATED}")' "$CORVUS_DATA_DIR/corvus.db"
    fi
    if [[ -f unhealthy ]]; then echo down >"$FAKE_DIR/running"; else echo up >"$FAKE_DIR/running"; fi
    ;;
esac`,
  curl: `out= fmt= dump= url=
while (($#)); do
  case $1 in
    -o) out=$2; shift 2 ;;
    -w) fmt=$2; shift 2 ;;
    -D) dump=$2; shift 2 ;;
    -H | --max-time) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
reply() {
  [[ -n $out ]] && printf '%s' "$2" >"$out" || printf '%s' "$2"
  [[ -n $dump ]] && printf '%s' "$3" >"$dump"
  [[ -n $fmt ]] && printf '%s' "$fmt" | sed "s/%{http_code}/$1/"
  return 0
}
case $url in
  *api.github.com*)
    [[ -f $FAKE_DIR/curl-fail ]] && exit 7
    code=200; [[ -f $FAKE_DIR/ci.status ]] && code=$(<"$FAKE_DIR/ci.status")
    body=; [[ -f $FAKE_DIR/ci.json ]] && body=$(<"$FAKE_DIR/ci.json")
    headers=; [[ -f $FAKE_DIR/ci.headers ]] && headers=$(<"$FAKE_DIR/ci.headers")
    reply "$code" "$body" "$headers" ;;
  *127.0.0.1*/api/activity)
    [[ -f $FAKE_DIR/activity.json ]] || exit 22
    reply 200 "$(<"$FAKE_DIR/activity.json")" '' ;;
  *127.0.0.1*)
    [[ $(cat "$FAKE_DIR/running" 2>/dev/null) == up ]] || exit 7
    reply 200 '' '' ;;
  *) exit 6 ;;
esac`,
  pnpm: `echo "pnpm $*" >>"$FAKE_DIR/calls"
if [[ $1 == build && -f $FAKE_DIR/kill-at-build ]]; then
  n=$(<"$FAKE_DIR/kill-at-build")
  if ((n <= 1)); then rm "$FAKE_DIR/kill-at-build"; kill -9 "$PPID"; exit 1; fi
  echo $((n - 1)) >"$FAKE_DIR/kill-at-build"
fi`,
  mise: 'exit 0',
  uv: 'exit 0',
}

const CI_GREEN = { check_runs: [{ name: 'check', status: 'completed', conclusion: 'success' }] }

type Run = { code: number | null; signal: string | null; out: string }

async function setUp() {
  const root = await tempDir('corvus-pull-deploy-')
  const origin = join(root, 'origin.git')
  const seed = join(root, 'seed')
  const repo = join(root, 'checkout')
  const dataDir = join(root, 'data')
  const fake = join(root, 'fake')
  const bin = join(root, 'bin')
  const home = join(root, 'home')
  for (const dir of [seed, dataDir, fake, bin, home]) await mkdir(dir, { recursive: true })
  for (const [name, body] of Object.entries(TOOLS)) {
    await writeFile(join(bin, name), `#!/usr/bin/env bash\n${body}\n`)
    await chmod(join(bin, name), 0o755)
  }

  await git(root, 'init', '--quiet', '--bare', '-b', 'main', origin)
  await git(seed, 'init', '--quiet', '-b', 'main')
  await mkdir(join(seed, 'apps/server/src'), { recursive: true })
  await mkdir(join(seed, 'tools/pdf-extract'), { recursive: true })
  await writeFile(join(seed, 'tools/pdf-extract/.keep'), '')
  await writeFile(join(seed, 'package.json'), '{ "type": "module" }\n')
  // Restores go through the real CLI.
  await writeFile(
    join(seed, 'apps/server/src/cli.ts'),
    `import { spawnSync } from 'node:child_process'
const run = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ${JSON.stringify(CLI)}, ...process.argv.slice(2)], { stdio: 'inherit' })
process.exit(run.status ?? 1)
`,
  )
  const first = await commitAll(seed, 'first')
  await git(seed, 'push', '--quiet', origin, 'main')
  await git(root, 'clone', '--quiet', origin, repo)

  const env = {
    PATH: [bin, dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    HOME: home,
    CORVUS_REPO: repo,
    CORVUS_DATA_DIR: dataDir,
    CORVUS_HEALTH_WAIT: '2',
    FAKE_DIR: fake,
  }
  await new Promise<void>((resolve, reject) => {
    execFile(process.execPath, [CLI, 'notebook', 'list'], { env }, (err) =>
      err ? reject(err) : resolve(),
    )
  })
  const db = join(dataDir, 'corvus.db')
  const startVersion = userVersion(db)
  await writeFile(join(fake, 'ci.json'), JSON.stringify(CI_GREEN))

  return {
    first,
    repo,
    dataDir,
    startVersion,
    db,
    async push(message: string, files: Record<string, string> = {}): Promise<string> {
      for (const [name, text] of Object.entries(files)) await writeFile(join(seed, name), text)
      const sha = await commitAll(seed, message)
      await git(seed, 'push', '--quiet', origin, 'main')
      return sha
    },
    ci: (json: unknown) => writeFile(join(fake, 'ci.json'), JSON.stringify(json)),
    ciError: async (status: number, body = '', headers = '') => {
      await writeFile(join(fake, 'ci.status'), String(status))
      await writeFile(join(fake, 'ci.json'), body)
      if (headers) await writeFile(join(fake, 'ci.headers'), headers)
    },
    ciTransportFailure: () => writeFile(join(fake, 'curl-fail'), '1'),
    tokenHintShown: async () => {
      await mkdir(join(dataDir, 'deploy'), { recursive: true })
      await writeFile(join(dataDir, 'deploy', 'ci-token-hint'), '')
    },
    activity: (json: unknown | null) =>
      json === null
        ? rm(join(fake, 'activity.json'), { force: true })
        : writeFile(join(fake, 'activity.json'), JSON.stringify(json)),
    killAtBuild: (n: number) => writeFile(join(fake, 'kill-at-build'), String(n)),
    async calls(): Promise<string[]> {
      const text = await readFile(join(fake, 'calls'), 'utf8').catch(() => '')
      await rm(join(fake, 'calls'), { force: true })
      return text.split('\n').filter((line) => line !== '')
    },
    head: async () => (await git(repo, 'rev-parse', 'HEAD')).trim(),
    state: (name: string) =>
      readFile(join(dataDir, 'deploy', name), 'utf8').then(
        (text) => text.trim(),
        () => null,
      ),
    backups: async () => (await readdir(join(dataDir, 'backups')).catch(() => [])).sort(),
    run: (extraEnv?: Record<string, string>) =>
      new Promise<Run>((resolve) => {
        execFile(
          'bash',
          [SCRIPT],
          { env: { ...env, ...extraEnv }, encoding: 'utf8' },
          (err, stdout, stderr) => {
            const failed = err as (Error & { code?: unknown; signal?: unknown }) | null
            resolve({
              code: failed === null ? 0 : typeof failed.code === 'number' ? failed.code : null,
              signal: typeof failed?.signal === 'string' ? failed.signal : null,
              out: stdout + stderr,
            })
          },
        )
      }),
  }
}

function userVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const row = db.prepare('PRAGMA user_version').get()
    return Number(row?.user_version)
  } finally {
    db.close()
  }
}

const canRun =
  process.platform !== 'win32' &&
  ['/usr/bin/flock', '/bin/flock', '/usr/local/bin/flock'].some((path) => existsSync(path))

describe.skipIf(!canRun)('pull-deploy.sh', { timeout: 60_000 }, () => {
  it('does nothing while the checkout is at origin/main or CI has not passed', async () => {
    const host = await setUp()
    expect(await host.run()).toMatchObject({ code: 0, out: '' })

    const next = await host.push('second', { b: 'b' })
    await host.ci({ check_runs: [{ name: 'check', status: 'in_progress', conclusion: null }] })
    expect((await host.run()).out).toContain(`CI still running on ${next.slice(0, 7)}`)
    await host.ci({ check_runs: [{ name: 'check', status: 'completed', conclusion: 'failure' }] })
    expect((await host.run()).out).toContain('CI failed')
    expect((await host.run()).out).toBe('')
    expect(await host.head()).toBe(host.first)
    expect(await host.calls()).toEqual([])
  })

  it('deploys a commit whose CI passed', async () => {
    const host = await setUp()
    const next = await host.push('second', { b: 'b' })
    const run = await host.run()
    expect(run).toMatchObject({ code: 0 })
    expect(run.out).toContain(`deployed ${next.slice(0, 7)}`)
    expect(await host.head()).toBe(next)
    expect(await host.state('deployed')).toBe(next)
    expect(await host.state('deploying')).toBeNull()
    expect(await host.calls()).toEqual([
      'pnpm install --frozen-lockfile --prefer-offline',
      'pnpm build',
      'systemctl --user restart corvus.service',
    ])
    expect(await host.backups()).toEqual([expect.stringMatching(/^deploy-before-/)])
  })

  it('reports a GitHub API rate limit cleanly and leaves HEAD untouched', async () => {
    const host = await setUp()
    await host.push('second', { b: 'b' })
    await host.tokenHintShown()
    await host.ciError(
      403,
      JSON.stringify({ message: 'API rate limit exceeded for 203.0.113.1' }),
      'HTTP/2 403\r\nx-ratelimit-remaining: 0\r\n',
    )

    const run = await host.run()
    expect(run.code).toBe(0)
    const lines = run.out.split('\n').filter((line) => line !== '')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('HTTP 403')
    expect(lines[0]).toContain('rate limit')
    expect(run.out).not.toMatch(/SyntaxError|Unexpected end of JSON input/)
    expect(await host.head()).toBe(host.first)
    expect(await host.state('deploying')).toBeNull()
  })

  it('reports a non-rate-limit API failure and a transport failure cleanly', async () => {
    const host = await setUp()
    await host.push('second', { b: 'b' })
    await host.tokenHintShown()
    await host.ciError(500, JSON.stringify({ message: 'Internal Server Error' }))
    const server = await host.run()
    expect(server.code).toBe(0)
    expect(server.out).toContain('HTTP 500')
    expect(server.out).not.toContain('rate limit')
    expect(server.out).not.toMatch(/SyntaxError|Unexpected end of JSON input/)
    expect(await host.head()).toBe(host.first)

    await host.ciTransportFailure()
    const transport = await host.run()
    expect(transport.code).toBe(0)
    expect(transport.out).toContain('curl transport error')
    expect(transport.out).not.toMatch(/SyntaxError|Unexpected end of JSON input/)
    expect(await host.head()).toBe(host.first)
  })

  it('logs the unauthenticated GitHub API hint once and never with GH_TOKEN set', async () => {
    const host = await setUp()
    await host.push('second', { b: 'b' })
    const first = await host.run()
    expect(first.code).toBe(0)
    expect(first.out).toContain('rate-limited without a token')
    expect(await host.state('ci-token-hint')).toBe('')

    await host.push('third', { c: 'c' })
    const second = await host.run()
    expect(second.code).toBe(0)
    expect(second.out).not.toContain('rate-limited without a token')

    const authed = await setUp()
    await authed.push('second', { b: 'b' })
    const run = await authed.run({ GH_TOKEN: 'test-token' })
    expect(run.code).toBe(0)
    expect(run.out).not.toContain('rate-limited without a token')
    expect(await authed.state('ci-token-hint')).toBeNull()
  })

  it('rolls back a failed deploy and restores the database its migration changed', async () => {
    const host = await setUp()
    const bad = await host.push('bad', { migrate: '', unhealthy: '' })
    const run = await host.run()
    expect(run.code).toBe(1)
    expect(run.out).toContain('schema changed during the failed deploy')
    expect(run.out).toContain(`rolled back to ${host.first.slice(0, 7)}`)
    expect(await host.head()).toBe(host.first)
    expect(await host.state('failed')).toBe(bad)
    expect(await host.state('deploying')).toBeNull()
    expect(userVersion(host.db)).toBe(host.startVersion)

    const kept = (await host.backups()).filter((name) => name.endsWith('-before-restore.db'))
    expect(kept).toHaveLength(1)
    expect(userVersion(join(host.dataDir, 'backups', kept[0] ?? ''))).toBe(MIGRATED)
    expect((await host.calls()).filter((call) => call.startsWith('systemctl'))).toEqual([
      'systemctl --user restart corvus.service',
      'systemctl --user stop corvus.service',
      'systemctl --user start corvus.service',
    ])

    expect(await host.run()).toMatchObject({ code: 0, out: '' })
    expect(await host.calls()).toEqual([])
  })

  it('leaves the database alone when a failed deploy changed no schema', async () => {
    const host = await setUp()
    await host.push('bad', { unhealthy: '' })
    const run = await host.run()
    expect(run.code).toBe(1)
    expect(run.out).not.toContain('schema changed')
    expect(await host.head()).toBe(host.first)
    expect((await host.backups()).filter((name) => name.includes('before-restore'))).toEqual([])
  })

  it('finishes a deploy cut short after the fast-forward', async () => {
    const host = await setUp()
    const next = await host.push('second', { b: 'b' })
    await host.killAtBuild(1)
    expect((await host.run()).signal).toBe('SIGKILL')
    expect(await host.head()).toBe(next)
    expect(await host.state('deploying')).not.toBeNull()
    expect(await host.state('deployed')).toBeNull()
    await host.calls()

    const run = await host.run()
    expect(run.code).toBe(0)
    expect(run.out).toContain(`finishing the deploy of ${next.slice(0, 7)}`)
    expect(await host.calls()).toContain('systemctl --user restart corvus.service')
    expect(await host.state('deployed')).toBe(next)
    expect(await host.state('deploying')).toBeNull()
    expect(await host.backups()).toHaveLength(1)
  })

  it('finishes a rollback cut short, restoring the copy taken before the deploy', async () => {
    const host = await setUp()
    const bad = await host.push('bad', { migrate: '', unhealthy: '' })
    await host.killAtBuild(2)
    expect((await host.run()).signal).toBe('SIGKILL')
    expect(await host.head()).toBe(host.first)
    expect(userVersion(host.db)).toBe(MIGRATED)

    const run = await host.run()
    expect(run.code).toBe(1)
    expect(run.out).toContain(`finishing the rollback of ${bad.slice(0, 7)}`)
    expect(run.out).toContain(`rolled back to ${host.first.slice(0, 7)}`)
    expect(userVersion(host.db)).toBe(host.startVersion)
    expect(await host.state('deploying')).toBeNull()
    expect(await host.run()).toMatchObject({ code: 0, out: '' })
  })

  it('waits while Corvus is busy, deploys once idle, and honors the wait limit and FORCE=1', async () => {
    const host = await setUp()
    const next = await host.push('second', { b: 'b' })
    await host.activity({ busy: true, turns: 1, podcast: true, ingest: false })

    // First run sees active work, logs why it is waiting, and leaves HEAD untouched.
    const waiting = await host.run({ CORVUS_BUSY_WAIT: '600' })
    expect(waiting.code).toBe(0)
    expect(waiting.out).toContain(
      `waiting to deploy ${next.slice(0, 7)}: 1 chat turn, podcast generation running`,
    )
    expect(await host.head()).toBe(host.first)
    expect(await host.calls()).toEqual([])
    expect(await host.state('waiting')).toMatch(/^\d+$/)

    // Once Corvus goes idle, the next run deploys normally and clears the wait state.
    await host.activity({ busy: false, turns: 0, podcast: false, ingest: false })
    const deployed = await host.run({ CORVUS_BUSY_WAIT: '600' })
    expect(deployed.code).toBe(0)
    expect(deployed.out).toContain(`deployed ${next.slice(0, 7)}`)
    expect(await host.head()).toBe(next)
    expect(await host.state('waiting')).toBeNull()

    // A stuck job past CORVUS_BUSY_WAIT does not block deploys forever.
    const third = await host.push('third', { c: 'c' })
    await host.activity({ busy: true, turns: 0, podcast: false, ingest: true })
    const past = Math.floor(Date.now() / 1000) - 120
    await writeFile(join(host.dataDir, 'deploy', 'waiting'), `${past}\n`)
    const timedOut = await host.run({ CORVUS_BUSY_WAIT: '60' })
    expect(timedOut.code).toBe(0)
    expect(timedOut.out).toContain(
      `wait limit (60s) reached for ${third.slice(0, 7)} with PDF extraction running; deploying anyway`,
    )
    expect(await host.head()).toBe(third)
    expect(await host.state('waiting')).toBeNull()

    // FORCE=1 deploys immediately even when Corvus is busy.
    const fourth = await host.push('fourth', { d: 'd' })
    await host.activity({ busy: true, turns: 2, podcast: false, ingest: false })
    const forced = await host.run({ FORCE: '1', CORVUS_BUSY_WAIT: '600' })
    expect(forced.code).toBe(0)
    expect(forced.out).toContain(`deployed ${fourth.slice(0, 7)}`)
    expect(await host.head()).toBe(fourth)
  })
})
