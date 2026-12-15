import { execFile } from 'node:child_process'
import { existsSync, readlinkSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createFakeProvider, type FakeProvider } from '@corvus/provider-testing/fake'
import { git, tempDir } from '@corvus/testing/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CORVUS_ROOT } from './build.ts'
import { createThread, listThreads } from './chat/threads.ts'
import { type CliIo, resolveNotebook, takeNotebookFlag } from './cli/args.ts'
import { runCli } from './cli.ts'
import { dateIn } from './learner-time.ts'
import { createNotebook, deleteNotebook } from './notebooks/notebooks.ts'
import { getSource } from './registry.ts'
import { openMemoryDb } from './store/db.ts'

const CLI_ENV_KEYS = [
  'CORVUS_NOTEBOOK',
  'CORVUS_NOTEBOOK_ID',
  'CORVUS_PORT',
  'CORVUS_DATA_DIR',
  'CORVUS_THREAD_ID',
  'CORVUS_MODEL',
  'CORVUS_VIEWER',
  'CORVUS_TURN_STARTED_AT',
  'CORVUS_TIME_ZONE',
  'CORVUS_MCP_READONLY',
] as const

const savedEnv = new Map<string, string | undefined>()

beforeEach(() => {
  savedEnv.clear()
  for (const key of CLI_ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
})

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function linksTo(link: string, target: string): boolean {
  try {
    return resolve(link, '..', readlinkSync(link)) === target
  } catch {
    return false
  }
}

function createIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  const io: CliIo = {
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
  }
  return { io, out, err }
}

describe('cli', () => {
  it('exits with 2 and prints usage for no args and unknown command', async () => {
    const db = openMemoryDb()

    const noArgs = createIo()
    const codeNoArgs = await runCli([], db, noArgs.io)
    expect(codeNoArgs).toBe(2)
    expect(noArgs.err.join('\n')).toContain('Usage: corvus')

    const unknownCmd = createIo()
    const codeUnknown = await runCli(['foobar'], db, unknownCmd.io)
    expect(codeUnknown).toBe(2)
    expect(unknownCmd.err.join('\n')).toContain('Unknown command: foobar')

    const helpCmd = createIo()
    const codeHelp = await runCli(['help'], db, helpCmd.io)
    expect(codeHelp).toBe(0)
    expect(helpCmd.out.join('\n')).toContain('Usage: corvus')

    const versionCmd = createIo()
    const codeVersion = await runCli(['--version'], db, versionCmd.io)
    expect(codeVersion).toBe(0)
    expect(versionCmd.out).toEqual([
      expect.stringMatching(
        /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)? \((?:[0-9a-f]{7}(?: \d{4}-\d\d-\d\d)?(?:, local changes)?|commit unknown)\)$/,
      ),
    ])
  })

  it('adds (auto-detecting folder and git), lists, and removes sources', async () => {
    const db = openMemoryDb()

    const folderDir = await tempDir('corvus-cli-folder-')
    await writeFile(join(folderDir, 'notes.md'), '# Notes\n\nSome notes.\n')
    const addFolderIo = createIo()
    const addFolderCode = await runCli(['source', 'add', 'fsrc', folderDir], db, addFolderIo.io)
    expect(addFolderCode).toBe(0)
    expect(getSource(db, 'fsrc')?.kind).toBe('folder')
    expect(addFolderIo.out[0]).toBe(`Added folder source fsrc (${folderDir})`)
    expect(addFolderIo.out[1]).toMatch(/^fsrc: \+1 ~0 -0 =0 \(\d+ chunks\) in \d+ms$/)

    const gitDir = await tempDir('corvus-cli-git-')
    await git(gitDir, 'init')
    await writeFile(join(gitDir, 'main.c'), 'int main() { return 0; }\n')
    await git(gitDir, 'add', '-A')
    await git(gitDir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'initial commit')
    const addGitIo = createIo()
    const addGitCode = await runCli(['source', 'add', 'gsrc', gitDir], db, addGitIo.io)
    expect(addGitCode).toBe(0)
    expect(getSource(db, 'gsrc')?.kind).toBe('git')

    const listIo = createIo()
    const listCode = await runCli(['source', 'list'], db, listIo.io)
    expect(listCode).toBe(0)
    const listOutput = listIo.out.join('\n')
    expect(listOutput).toMatch(new RegExp(`fsrc  folder  ${folderDir}  last indexed: \\d{4}-`))
    expect(listOutput).toMatch(new RegExp(`gsrc  git  ${gitDir}  last indexed: \\d{4}-`))

    const removeIo = createIo()
    const removeCode = await runCli(['source', 'remove', 'fsrc'], db, removeIo.io)
    expect(removeCode).toBe(0)
    expect(getSource(db, 'fsrc')).toBeNull()
  })

  it('refuses to clone anything but a public https address, and pulls only clones', async () => {
    const db = openMemoryDb()
    const notHttps = createIo()
    expect(
      await runCli(
        ['source', 'add', 'ostep', 'http://github.com/someone/ostep.git'],
        db,
        notHttps.io,
      ),
    ).toBe(1)
    expect(notHttps.err).toEqual(['Only https repository addresses can be cloned'])
    const folderKind = createIo()
    expect(
      await runCli(
        ['source', 'add', 'ostep', 'https://github.com/someone/ostep.git', '--kind', 'folder'],
        db,
        folderKind.io,
      ),
    ).toBe(2)
    expect(getSource(db, 'ostep')).toBeNull()

    const folderDir = await tempDir('corvus-cli-folder-')
    await runCli(['source', 'add', 'fsrc', folderDir], db, createIo().io)
    const pull = createIo()
    expect(await runCli(['source', 'pull', 'fsrc'], db, pull.io)).toBe(1)
    expect(pull.err[0]).toMatch(/nothing to pull/)
  })

  it('parses --role rules and rejects invalid roles with exit 2', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-cli-roles-')
    await writeFile(join(folderDir, 'a.md'), '# A\n')

    const badRoleIo = createIo()
    const badRoleCode = await runCli(
      ['source', 'add', 'bad-role', folderDir, '--role', 'chapters/**=invalidRole'],
      db,
      badRoleIo.io,
    )
    expect(badRoleCode).toBe(2)
    expect(badRoleIo.err.join('\n')).toContain('Invalid role')

    const badSyntaxIo = createIo()
    const badSyntaxCode = await runCli(
      ['source', 'add', 'bad-syntax', folderDir, '--role', 'chapters/**'],
      db,
      badSyntaxIo.io,
    )
    expect(badSyntaxCode).toBe(2)
    expect(badSyntaxIo.err.join('\n')).toContain('Invalid role rule')

    const validRoleIo = createIo()
    const validRoleCode = await runCli(
      [
        'source',
        'add',
        'good-role',
        folderDir,
        '--role',
        'chapters/**=reference',
        '--role',
        'exercises/**=progress',
      ],
      db,
      validRoleIo.io,
    )
    expect(validRoleCode).toBe(0)
    expect(getSource(db, 'good-role')?.config.roles).toEqual([
      { glob: 'chapters/**', role: 'reference' },
      { glob: 'exercises/**', role: 'progress' },
    ])
  })

  it('indexes sources and prints stats', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-cli-index-')
    await writeFile(join(folderDir, 'a.md'), '# Title A\nSome content here.\n')
    await writeFile(join(folderDir, 'b.md'), '# Title B\nMore content here.\n')

    await runCli(['source', 'add', 'idx-src', folderDir], db, createIo().io)

    await writeFile(join(folderDir, 'c.md'), '# Title C\nNew content.\n')
    const indexIo = createIo()
    const indexCode = await runCli(['index', 'idx-src'], db, indexIo.io)
    expect(indexCode).toBe(0)
    expect(indexIo.out[0]).toMatch(/^idx-src: \+1 ~0 -0 =2 \(\d+ chunks\) in \d+ms$/)

    const reindexIo = createIo()
    const reindexCode = await runCli(['index'], db, reindexIo.io)
    expect(reindexCode).toBe(0)
    expect(reindexIo.out[0]).toMatch(/^idx-src: \+0 ~0 -0 =3 \(\d+ chunks\) in \d+ms$/)
  })

  it('indexes only the chosen notebook with --notebook', async () => {
    const db = openMemoryDb()
    const one = await tempDir('corvus-cli-nb1-')
    const two = await tempDir('corvus-cli-nb2-')
    await writeFile(join(one, 'a.md'), '# A\n')
    await writeFile(join(two, 'b.md'), '# B\n')
    await runCli(['notebook', 'add', 'Second', '--id', 'nb2'], db, createIo().io)
    await runCli(['source', 'add', 'f1', one, '--notebook', 'default'], db, createIo().io)
    await runCli(['source', 'add', 'f2', two, '--notebook', 'nb2'], db, createIo().io)

    const scoped = createIo()
    expect(await runCli(['index', '--notebook', 'nb2'], db, scoped.io)).toBe(0)
    expect(scoped.out.map((line) => line.split(':')[0])).toEqual(['f2'])

    const all = createIo()
    expect(await runCli(['index'], db, all.io)).toBe(0)
    expect(all.out.map((line) => line.split(':')[0]).sort()).toEqual(['f1', 'f2'])
  })

  it('searches indexed sources, finds terms, and prints formatted hits', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-cli-search-')
    await writeFile(
      join(folderDir, 'sample.md'),
      '# Kernel Architecture\nVirtual memory management details.\n',
    )

    await runCli(['source', 'add', 'search-src', folderDir], db, createIo().io)
    await runCli(['index', 'search-src'], db, createIo().io)

    const searchIo = createIo()
    const searchCode = await runCli(['search', 'virtual', 'memory'], db, searchIo.io)
    expect(searchCode).toBe(0)
    const outStr = searchIo.out.join('\n')
    expect(outStr).toContain('search-src:sample.md#L1-2  [work]')
    expect(outStr.toLowerCase()).toContain('«virtual» «memory»')

    const noResultsIo = createIo()
    const noResultsCode = await runCli(['search', 'nonexistenttermxyz'], db, noResultsIo.io)
    expect(noResultsCode).toBe(0)
    expect(noResultsIo.out).toEqual(['no results'])
  })

  it('reads content with/without range, uses correct line numbers, and caps at 400 lines', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-cli-read-')

    const shortContent = 'line one\nline two\nline three\nline four\nline five\n'
    await writeFile(join(folderDir, 'short.txt'), shortContent)

    const bigLines = Array.from({ length: 450 }, (_, i) => `content line ${i + 1}`)
    await writeFile(join(folderDir, 'big.txt'), `${bigLines.join('\n')}\n`)

    await runCli(['source', 'add', 'read-src', folderDir], db, createIo().io)

    const readNoRangeIo = createIo()
    const readNoRangeCode = await runCli(['read', 'read-src:short.txt'], db, readNoRangeIo.io)
    expect(readNoRangeCode).toBe(0)
    expect(readNoRangeIo.out[0]).toBe(
      '1 │ line one\n2 │ line two\n3 │ line three\n4 │ line four\n5 │ line five',
    )

    const readRangeIo = createIo()
    const readRangeCode = await runCli(['read', 'read-src:short.txt#L2-4'], db, readRangeIo.io)
    expect(readRangeCode).toBe(0)
    expect(readRangeIo.out[0]).toBe('2 │ line two\n3 │ line three\n4 │ line four')

    const readBigIo = createIo()
    const readBigCode = await runCli(['read', 'read-src:big.txt'], db, readBigIo.io)
    expect(readBigCode).toBe(0)
    expect(readBigIo.out).toHaveLength(2)
    const formattedLines = (readBigIo.out[0] ?? '').split('\n')
    expect(formattedLines).toHaveLength(400)
    expect(formattedLines[0]).toBe('  1 │ content line 1')
    expect(formattedLines[399]).toBe('400 │ content line 400')
    expect(readBigIo.out[1]).toBe('… (50 more lines; use #Lstart-end)')

    const readBigRangeIo = createIo()
    const readBigRangeCode = await runCli(
      ['read', 'read-src:big.txt#L1-420'],
      db,
      readBigRangeIo.io,
    )
    expect(readBigRangeCode).toBe(0)
    expect(readBigRangeIo.out).toHaveLength(2)
    const formattedRangeLines = (readBigRangeIo.out[0] ?? '').split('\n')
    expect(formattedRangeLines).toHaveLength(400)
    expect(readBigRangeIo.out[1]).toBe('… (20 more lines; use #Lstart-end)')
  })

  it('lists git changes with commits and uncommitted files', async () => {
    const db = openMemoryDb()
    const gitDir = await tempDir('corvus-cli-changes-')
    await git(gitDir, 'init')

    await writeFile(join(gitDir, 'file.txt'), 'hello\n')
    await git(gitDir, 'add', '-A')
    await git(gitDir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'first commit')

    await runCli(['source', 'add', 'git-changes', gitDir], db, createIo().io)

    await writeFile(join(gitDir, 'uncommitted.txt'), 'uncommitted work\n')

    const changesIo = createIo()
    const changesCode = await runCli(['changes', 'git-changes'], db, changesIo.io)
    expect(changesCode).toBe(0)

    const output = changesIo.out.join('\n')
    expect(output).toContain('HEAD: ')
    expect(output).toContain('first commit')
    expect(output).toContain('+1 -0 file.txt')
    expect(output).toContain('uncommitted:')
    expect(output).toContain('?? uncommitted.txt')
  })

  it('fails with exit 1 when changes is called on a folder source', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-cli-folder-changes-')
    await writeFile(join(folderDir, 'a.txt'), 'hello\n')

    await runCli(['source', 'add', 'f-changes', folderDir], db, createIo().io)

    const changesIo = createIo()
    const changesCode = await runCli(['changes', 'f-changes'], db, changesIo.io)
    expect(changesCode).toBe(1)
    expect(changesIo.err.join('\n')).toContain('is not a git source')
  })
})

describe('watch', () => {
  async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!check()) {
      if (Date.now() > deadline) throw new Error('timed out waiting for condition')
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  it('indexes a new file live and stops on abort', async () => {
    const db = openMemoryDb()
    const dir = await tempDir('corvus-cli-watch-')
    await writeFile(join(dir, 'a.md'), '# A\n\nfirst file\n')
    const { io, out, err } = createIo()
    expect(await runCli(['source', 'add', 'notes', dir], db, io)).toBe(0)

    const stop = new AbortController()
    const running = runCli(['watch'], db, { ...io, signal: stop.signal })
    await waitFor(() => out.some((l) => l.startsWith('notes: watching (+0 ~0 -0')))

    await writeFile(join(dir, 'b.md'), '# B\n\nwatched_term here\n')
    await waitFor(() => out.includes('notes: added b.md'))
    expect(await runCli(['search', 'watched_term'], db, io)).toBe(0)
    expect(out.some((l) => l.startsWith('notes:b.md#L1-3'))).toBe(true)

    stop.abort()
    expect(await running).toBe(0)
    expect(err).toEqual([])
  })

  it('fails when there are no sources', async () => {
    const { io, err } = createIo()
    expect(await runCli(['watch'], openMemoryDb(), io)).toBe(1)
    expect(err[0]).toMatch(/No sources/)
  })
})

function fakeCliProvider(
  id = 'fake-provider',
  label = 'Fake Provider',
): FakeProvider & { fastModeReason: string | null } {
  const provider: FakeProvider & { fastModeReason: string | null } = Object.assign(
    createFakeProvider({
      id,
      label,
      detect: { available: true, detail: 'fake' },
      models: [
        {
          id: 'default',
          label: 'Default',
          resolved: 'claude-opus-5-5',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          fastMode: true,
        },
        {
          id: 'opus',
          label: 'Opus',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          fastMode: true,
        },
        {
          id: 'sonnet',
          label: 'Sonnet',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
      ],
      fastModeUnavailable: (): string | null => provider.fastModeReason,
      turn: () => [
        { type: 'text', text: 'default response\n' },
        { type: 'done', status: 'completed' },
      ],
    }),
    { fastModeReason: null },
  )
  return provider
}

describe('ask', () => {
  it('runs a turn, streams complete lines, formats tool calls, and prints thread status', async () => {
    const db = openMemoryDb()
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'first line\nsecond ' }
      yield {
        type: 'tool_call',
        id: 'tc-1',
        name: 'search',
        input: { query: 'load_buf' },
      }
      yield { type: 'tool_result', id: 'tc-1', output: 'result', isError: false }
      yield { type: 'text', text: 'line finished\n' }
      yield { type: 'done', status: 'completed' }
    })

    const { io, out, err } = createIo()
    const code = await runCli(['ask', 'how', 'does', 'buffer', 'work'], db, {
      ...io,
      providers: [provider],
    })

    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(out[0]).toBe('first line')
    expect(out[1]).toBe('second ')
    expect(out[2]).toBe('  → search {"query":"load_buf"}')
    expect(out[3]).toBe('line finished')
    expect(out[4]).toMatch(/^\[thread [0-9a-f-]+ · completed\]$/)
  })

  it('uses an existing thread when --thread is passed', async () => {
    const db = openMemoryDb()
    const thread = createThread(db, { notebookId: 'default', title: 'Existing Thread' })
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'reply\n' }
      yield { type: 'done', status: 'completed' }
    })

    const { io, out, err } = createIo()
    const code = await runCli(['ask', 'followup', '--thread', thread.id], db, {
      ...io,
      providers: [provider],
    })

    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(out).toContain(`[thread ${thread.id} · completed]`)
  })

  it('prints error to io.err and exits 1 on failed turn', async () => {
    const db = openMemoryDb()
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'partial answer\n' }
      yield { type: 'done', status: 'failed', error: 'LLM failed' }
    })

    const { io, out, err } = createIo()
    const code = await runCli(['ask', 'fail question'], db, {
      ...io,
      providers: [provider],
    })

    expect(code).toBe(1)
    expect(err).toContain('LLM failed')
    expect(out.some((l) => l.includes('· failed]'))).toBe(true)
  })

  it('requires a question and rejects unknown thread', async () => {
    const db = openMemoryDb()
    const provider = fakeCliProvider()

    const noQ = createIo()
    const codeNoQ = await runCli(['ask'], db, { ...noQ.io, providers: [provider] })
    expect(codeNoQ).toBe(2)
    expect(noQ.err.join('\n')).toContain('Usage: corvus ask')

    const badThread = createIo()
    const codeBadThread = await runCli(['ask', 'question', '--thread', 'unknown-id'], db, {
      ...badThread.io,
      providers: [provider],
    })
    expect(codeBadThread).toBe(1)
    expect(badThread.err.join('\n')).toContain('Unknown thread: unknown-id')

    const badModel = createIo()
    const codeBadModel = await runCli(['ask', 'hi', '--model', 'invalid-model'], db, {
      ...badModel.io,
      providers: [provider],
    })
    expect(codeBadModel).toBe(2)
    expect(badModel.err.join('\n')).toContain('Invalid model "invalid-model"')
  })

  it('prints reported model in the status line when known and passes model through', async () => {
    const db = openMemoryDb()
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'model', model: 'claude-opus-5-5' }
      yield { type: 'text', text: 'response text\n' }
      yield { type: 'done', status: 'completed' }
    })

    const { io, out, err } = createIo()
    const code = await runCli(['ask', 'hello', '--model', 'sonnet'], db, {
      ...io,
      providers: [provider],
    })

    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(provider.calls.at(-1)?.model).toBe('sonnet')
    expect(out.some((l) => l.includes('· claude-opus-5-5 · completed]'))).toBe(true)
  })

  it('validates --effort and --fast flags, passes them through, and includes them in status line', async () => {
    const db = openMemoryDb()
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'model', model: 'claude-opus-5-5' }
      yield { type: 'text', text: 'response\n' }
      yield { type: 'done', status: 'completed' }
    })

    const { io: ioBadEffort, err: errBadEffort } = createIo()
    const codeBadEffort = await runCli(['ask', 'hi', '--effort', 'invalid'], db, {
      ...ioBadEffort,
      providers: [provider],
    })
    expect(codeBadEffort).toBe(2)
    expect(errBadEffort.join('\n')).toContain('Invalid effort "invalid"')

    const { io: ioBadFast, err: errBadFast } = createIo()
    const codeBadFast = await runCli(['ask', 'hi', '--model', 'sonnet', '--fast'], db, {
      ...ioBadFast,
      providers: [provider],
    })
    expect(codeBadFast).toBe(2)
    expect(errBadFast.join('\n')).toContain('Model "sonnet" does not support fast mode')

    provider.fastModeReason = 'Fast mode is disabled by an environment setting'
    const { io: ioBlocked, err: errBlocked } = createIo()
    const codeBlocked = await runCli(['ask', 'hi', '--fast'], db, {
      ...ioBlocked,
      providers: [provider],
    })
    expect(codeBlocked).toBe(2)
    expect(errBlocked.join('\n')).toContain(
      'Fast mode is unavailable: Fast mode is disabled by an environment setting',
    )
    provider.fastModeReason = null

    const { io, out, err } = createIo()
    const code = await runCli(['ask', 'hello', '--effort', 'high', '--fast'], db, {
      ...io,
      providers: [provider],
    })
    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(provider.calls.at(-1)?.effort).toBe('high')
    expect(provider.calls.at(-1)?.fastMode).toBe(true)
    expect(out.some((l) => l.includes('· claude-opus-5-5 · high · fast · completed]'))).toBe(true)
  })
})

describe('threads', () => {
  it('lists threads newest first with correct formatting and respects --limit', async () => {
    const db = openMemoryDb()
    const t1 = createThread(db, { notebookId: 'default', title: 'Thread 1', provider: 'p1' })
    await new Promise((r) => setTimeout(r, 10))
    const t2 = createThread(db, { notebookId: 'default', title: 'Thread 2', provider: 'p2' })

    const { io, out, err } = createIo()
    const code = await runCli(['threads'], db, io)
    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(out).toHaveLength(2)
    expect(out[0]).toBe(`${t2.id}  ${t2.createdAt}  p2  Thread 2`)
    expect(out[1]).toBe(`${t1.id}  ${t1.createdAt}  p1  Thread 1`)

    const limitIo = createIo()
    const limitCode = await runCli(['threads', '--limit', '1'], db, limitIo.io)
    expect(limitCode).toBe(0)
    expect(limitIo.out).toHaveLength(1)
    expect(limitIo.out[0]).toBe(`${t2.id}  ${t2.createdAt}  p2  Thread 2`)
  })

  it('rejects positional arguments and invalid limit', async () => {
    const db = openMemoryDb()
    const posIo = createIo()
    const posCode = await runCli(['threads', 'unexpected'], db, posIo.io)
    expect(posCode).toBe(2)
    expect(posIo.err.join('\n')).toContain('Usage: corvus threads')

    const badLimitIo = createIo()
    const badLimitCode = await runCli(['threads', '--limit', '0'], db, badLimitIo.io)
    expect(badLimitCode).toBe(2)
    expect(badLimitIo.err.join('\n')).toContain('Limit must be a positive integer')
  })
})

describe('providers and eval', () => {
  it('lists providers with their detection result, models compact efforts, and fast mode status', async () => {
    const { io, out } = createIo()
    const provider = fakeCliProvider('fake-a', 'Fake A')
    const code = await runCli(['providers'], openMemoryDb(), {
      ...io,
      providers: [provider],
    })
    expect(code).toBe(0)
    expect(out).toEqual([
      'fake-a  available  fake  models: default (claude-opus-5-5; effort low..max; fast), opus (effort low..max; fast), sonnet (effort low..max)',
    ])

    provider.fastModeReason = 'Fast mode needs a first-party Anthropic account'
    const { io: ioBlocked, out: outBlocked } = createIo()
    await runCli(['providers'], openMemoryDb(), {
      ...ioBlocked,
      providers: [provider],
    })
    expect(outBlocked).toEqual([
      'fake-a  available  fake  models: default (claude-opus-5-5; effort low..max; fast), opus (effort low..max; fast), sonnet (effort low..max)',
      'fast mode unavailable: Fast mode needs a first-party Anthropic account',
    ])
  })

  it('runs an eval set, prints verdicts and writes a report', async () => {
    const db = openMemoryDb()
    const dir = await tempDir('corvus-cli-eval-')
    const setPath = join(dir, 'set.yaml')
    const reportPath = join(dir, 'report.md')
    await writeFile(
      setPath,
      [
        'source: notes',
        'questions:',
        '  - id: good',
        '    q: where is a?',
        '    cites: [a.md]',
        '  - id: bad',
        '    q: where is b?',
        '    cites: [b.md]',
        '',
      ].join('\n'),
    )
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'See notes:a.md#L1-2.' }
      yield { type: 'done', status: 'completed' }
    })
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'No idea.' }
      yield { type: 'done', status: 'completed' }
    })

    const { io, out } = createIo()
    const code = await runCli(['eval', setPath, '--out', reportPath], db, {
      ...io,
      providers: [provider],
    })
    expect(code).toBe(0)
    expect(out[0]).toMatch(/^good: pass/)
    expect(out[1]).toMatch(/^bad: fail .*missing a citation of b\.md/)
    const report = await readFile(reportPath, 'utf8')
    expect(report).toContain('**1 of 2** graded questions passed')
  })

  it('runs study log questions on a throwaway copy of the database', async () => {
    const db = openMemoryDb()
    const dir = await tempDir('corvus-cli-eval-')
    const setPath = join(dir, 'set.yaml')
    await writeFile(
      setPath,
      [
        'source: notes',
        'questions:',
        '  - id: plain',
        '    q: explain short reads',
        '    notTool: log_study',
        '    studyLog: [{ count: 0 }]',
        '',
      ].join('\n'),
    )
    const dataDir = join(dir, 'data')
    await mkdir(join(dataDir, 'books'), { recursive: true })
    let seenBooks: string[] = []
    const provider = fakeCliProvider()
    provider.scriptedTurns.push(async function* () {
      // Only this run's copy links to this test's books; other runs' corvus-eval-* dirs don't count.
      const copies = (await readdir(tmpdir())).filter((d) => d.startsWith('corvus-eval-'))
      seenBooks = copies
        .map((d) => join(tmpdir(), d))
        .filter((d) => linksTo(join(d, 'books'), join(dataDir, 'books')))
      yield { type: 'text', text: 'Pipes return what is there.' }
      yield { type: 'done', status: 'completed' }
    })

    const { io, out } = createIo()
    const code = await runCli(['eval', setPath, '--keep-threads'], db, {
      ...io,
      dataDir,
      providers: [provider],
    })
    expect(code).toBe(0)
    expect(out[0]).toMatch(/copy of the database/)
    expect(out[1]).toMatch(/^plain: pass/)
    expect(listThreads(db, 'default')).toEqual([])
    expect(seenBooks.length).toBeGreaterThan(0)
    expect(seenBooks.filter((d) => existsSync(d))).toEqual([])
  })

  it('manages notebooks and picks the notebook a command works in', async () => {
    const db = openMemoryDb()
    const run = async (...argv: string[]) => {
      const { io, out, err } = createIo()
      const code = await runCli(argv, db, io)
      return { code, out, err }
    }

    expect((await run('threads')).code).toBe(0)

    expect(await run('notebook', 'add', 'Operating', 'systems')).toMatchObject({
      code: 0,
      out: ['Added notebook operating-systems: Operating systems'],
    })
    expect((await run('notebook', 'list')).out).toEqual([
      'default  My notebook',
      'operating-systems  Operating systems',
    ])

    const ambiguous = await run('threads')
    expect(ambiguous.code).toBe(1)
    expect(ambiguous.err[0]).toContain('Choose a notebook with --notebook')

    createThread(db, { notebookId: 'operating-systems', title: 'Scheduling' })
    const scoped = await run('threads', '--notebook', 'operating-systems')
    expect(scoped.code).toBe(0)
    expect(scoped.out[0]).toContain('Scheduling')
    expect((await run('--notebook=default', 'threads')).out).toEqual([])
    expect((await run('threads', '--notebook', 'nope')).err).toEqual(['Unknown notebook: nope'])

    expect((await run('notebook', 'rename', 'default', 'Systems')).code).toBe(0)
    expect((await run('notebook', 'remove', 'operating-systems')).code).toBe(1)
    const dataDir = await tempDir('corvus-cli-nb-')
    const { io } = createIo()
    expect(
      await runCli(['notebook', 'remove', 'operating-systems', '--yes'], db, { ...io, dataDir }),
    ).toBe(0)
    expect((await run('notebook', 'list')).out).toEqual(['default  Systems'])
  })

  it('extracts a PDF into a job, adds a chapter from it and lists its flags', async () => {
    const db = openMemoryDb()
    const dir = await tempDir('corvus-cli-pdf-')
    const dataDir = join(dir, 'data')
    // Stands in for the Python extractor (CORVUS_PDF_EXTRACT): one chapter, one flag.
    const fake = join(dir, 'fake-extract')
    await writeFile(
      fake,
      `#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const out = process.argv[4]
mkdirSync(join(out, 'chapters'), { recursive: true })
mkdirSync(join(out, 'flags'))
writeFileSync(join(out, 'chapters', '06-files.md'), '# Files\\n\\n## Disks\\n\\nA dis-\\nk.\\n')
writeFileSync(join(out, 'flags', 'page-001.png'), 'png')
writeFileSync(join(out, 'flags.json'), JSON.stringify({ version: 1, flags: [{ id: 'f1', chapter: '06',
  page: 1, pdf_page: 1, kind: 'hyphen', reason: 'unsure hyphen', block: 'A dis-k.', line: 4,
  image: 'flags/page-001.png' }] }))
writeFileSync(join(out, 'edits.json'), JSON.stringify({ edits: [{ chapter: 'ch06', pdfPage: 1,
  provider: 'claude-code', model: 'sonnet', status: 'refused', reason: 'characters added: x',
  oldText: 'a', newText: 'b', costUsd: 0.01, at: '2026-12-01T10:00:00.000Z' }] }))
console.log(JSON.stringify({ chapters: [{ number: '06', title: 'Files', file: 'chapters/06-files.md',
  blocks: 3, figures: 0 }], pages: 1, flags: 1, seconds: 0.2 }))
`,
      { mode: 0o755 },
    )
    const pdf = join(dir, 'files.pdf')
    await writeFile(pdf, '%PDF-1.7\n')
    const run = async (...argv: string[]) => {
      const { io, out, err } = createIo()
      const code = await runCli(argv, db, { ...io, dataDir })
      return { code, out, err }
    }
    process.env.CORVUS_PDF_EXTRACT = fake
    let extracted: Awaited<ReturnType<typeof run>>
    try {
      extracted = await run('book', 'extract', pdf, '--pages', '1-1')
    } finally {
      delete process.env.CORVUS_PDF_EXTRACT
    }
    expect(extracted.code).toBe(0)
    expect(extracted.out[0]).toMatch(/^Extracted 1 pages of files\.pdf in 0\.2s: 1 flag \(/)
    const job = /--job (\S+)/.exec(extracted.out.at(-1) ?? '')?.[1] ?? ''
    expect(job).toMatch(/^files-[0-9a-f]{8}$/)

    const added = await run(
      'book',
      'add',
      'pdfbook',
      '--job',
      job,
      '--chapter',
      '06',
      '--title',
      'Files',
      '--author',
      'A',
    )
    expect(added.code).toBe(0)
    expect(added.out[0]).toContain('1 open flag,')
    const flags = await run('book', 'flags', 'pdfbook')
    expect(flags.out).toEqual([
      expect.stringMatching(/^f[0-9a-f]{12} {2}ch06 p1 {2}b[0-9a-f]{6,} {2}hyphen: unsure hyphen$/),
    ])
    expect((await run('book', 'edits', 'pdfbook', '--refused')).out).toEqual([
      `ch06 p1  refused  claude-code sonnet  ${dateIn(new Date('2026-12-01T10:00:00.000Z'), null)}: characters added: x`,
    ])
    expect((await run('book', 'edits', 'pdfbook', '--chapter', 'ch07')).out).toEqual([
      'No agent edits',
    ])
    expect((await run('book', 'add', 'x', 'folder', '--job', job, '--chapter', '06')).code).toBe(2)
    expect((await run('book', 'extract', pdf, '--pages', 'all')).code).toBe(2)
  })

  it('splits and resets a headingless book chapter via `book split`', async () => {
    const db = openMemoryDb()
    const dir = await tempDir('corvus-cli-split-')
    const dataDir = join(dir, 'data')
    const folder = join(dir, 'novel')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    const text = '# Chapter I\n\nFirst para.\n\nSecond para.\n\nThird para.\n\nFourth para.\n'
    await writeFile(join(folder, 'chapters', '01-chapter-i.md'), text)

    const { io: addIo } = createIo()
    expect(
      await runCli(
        ['book', 'add', 'novel', folder, '--chapter', '01', '--title', 'Novel', '--author', 'A'],
        db,
        { ...addIo, dataDir },
      ),
    ).toBe(0)

    const provider = createFakeProvider({
      models: [],
      detect: { available: true, detail: '' },
      async complete(input) {
        const ids = [...input.text.matchAll(/^\[(b[0-9a-f]{6,})\]/gm)].map((m) => m[1] ?? '')
        return {
          text: `<splits>${JSON.stringify([
            { block: ids[0], title: 'Opening' },
            { block: ids[2], title: 'Later' },
          ])}</splits>`,
          model: 'fake-1',
          costUsd: 0.01,
        }
      },
    })

    const dry = createIo()
    expect(
      await runCli(
        ['book', 'split', 'novel', '--chapter', '01', '--provider', 'fake', '--dry-run'],
        db,
        { ...dry.io, dataDir, providers: [provider] },
      ),
    ).toBe(0)
    expect(dry.out[0]).toBe('Proposed 2 sections:')

    const applied = createIo()
    expect(
      await runCli(['book', 'split', 'novel', '--chapter', '01', '--provider', 'fake'], db, {
        ...applied.io,
        dataDir,
        providers: [provider],
      }),
    ).toBe(0)
    expect(applied.out[0]).toBe('Split ch01 in book novel into 2 sections:')
    expect(applied.out[1]).toContain('ch01/01-opening.md')
    expect(applied.out[2]).toContain('ch01/02-later.md')

    const reset = createIo()
    expect(
      await runCli(['book', 'split', 'novel', '--chapter', '01', '--reset'], db, {
        ...reset.io,
        dataDir,
      }),
    ).toBe(0)
    expect(reset.out[0]).toBe('Reset ch01 in book novel to 1 section')
  })
})

describe('takeNotebookFlag and resolveNotebook', () => {
  it('extracts --notebook <id> and --notebook=<id> from any position', () => {
    expect(takeNotebookFlag(['threads', '--notebook', 'nb1', '--limit', '5'])).toEqual({
      args: ['threads', '--limit', '5'],
      notebook: 'nb1',
    })
    expect(takeNotebookFlag(['--notebook=nb2', 'search', 'paging'])).toEqual({
      args: ['search', 'paging'],
      notebook: 'nb2',
    })
    expect(takeNotebookFlag(['threads', '--notebook', 'a', '--notebook=b'])).toEqual({
      args: ['threads'],
      notebook: 'b',
    })
    expect(takeNotebookFlag(['threads'])).toEqual({ args: ['threads'], notebook: undefined })
  })

  it('throws when --notebook is missing a value', () => {
    expect(() => takeNotebookFlag(['threads', '--notebook'])).toThrow(
      '--notebook needs a notebook id',
    )
    expect(() => takeNotebookFlag(['threads', '--notebook', '--limit', '1'])).toThrow(
      '--notebook needs a notebook id',
    )
  })

  it('resolves notebook precedence, single default, unknown, ambiguous, and empty cases', async () => {
    const db = openMemoryDb()
    expect(resolveNotebook(db)).toBe('default')
    expect(resolveNotebook(db, undefined, '', 'default')).toBe('default')
    expect(() => resolveNotebook(db, 'missing')).toThrow('Unknown notebook: missing')

    createNotebook(db, { id: 'nb2', name: 'Second' })
    expect(resolveNotebook(db, 'nb2', 'default')).toBe('nb2')
    expect(resolveNotebook(db, undefined, 'nb2')).toBe('nb2')
    expect(() => resolveNotebook(db)).toThrow(
      'Choose a notebook with --notebook <id> or CORVUS_NOTEBOOK:\n  default  My notebook\n  nb2  Second',
    )

    const dir = await tempDir('corvus-cli-empty-nb-')
    await deleteNotebook(db, 'default', { uploadsDir: dir, booksDir: dir })
    await deleteNotebook(db, 'nb2', { uploadsDir: dir, booksDir: dir })
    expect(() => resolveNotebook(db)).toThrow(
      'No notebooks yet; create one with `corvus notebook add <name>`',
    )
  })

  it('prefers --notebook over CORVUS_NOTEBOOK in runCli', async () => {
    const db = openMemoryDb()
    createNotebook(db, { id: 'nb2', name: 'Second' })
    createThread(db, { notebookId: 'default', title: 'In Default' })
    createThread(db, { notebookId: 'nb2', title: 'In Second' })

    process.env.CORVUS_NOTEBOOK = 'nb2'
    const fromEnv = createIo()
    expect(await runCli(['threads'], db, fromEnv.io)).toBe(0)
    expect(fromEnv.out[0]).toContain('In Second')

    const fromFlag = createIo()
    expect(await runCli(['threads', '--notebook', 'default'], db, fromFlag.io)).toBe(0)
    expect(fromFlag.out[0]).toContain('In Default')

    const missingVal = createIo()
    expect(await runCli(['threads', '--notebook'], db, missingVal.io)).toBe(2)
    expect(missingVal.err).toEqual(['--notebook needs a notebook id'])
  })
})

describe('serve and mcp argument validation', () => {
  it('rejects invalid serve flags, positionals, and ports', async () => {
    const db = openMemoryDb()

    const extraPos = createIo()
    expect(await runCli(['serve', 'extra'], db, extraPos.io)).toBe(2)
    expect(extraPos.err).toEqual(['Usage: corvus serve [--port <n>] [--host <h>] [--no-web]'])

    const badFlag = createIo()
    expect(await runCli(['serve', '--unknown'], db, badFlag.io)).toBe(2)
    expect(badFlag.err[0]).toContain("Unknown option '--unknown'")

    const zeroPort = createIo()
    expect(await runCli(['serve', '--port', '0'], db, zeroPort.io)).toBe(2)
    expect(zeroPort.err).toEqual(['Port must be from 1 to 65535, got 0'])

    const badPort = createIo()
    expect(await runCli(['serve', '--port', 'abc'], db, badPort.io)).toBe(2)
    expect(badPort.err).toEqual(['Port must be from 1 to 65535, got abc'])
  })

  it('rejects extra arguments to mcp', async () => {
    const db = openMemoryDb()
    const { io, err } = createIo()
    expect(await runCli(['mcp', 'extra'], db, io)).toBe(2)
    expect(err).toEqual(['Usage: corvus mcp'])
  })

  it('spawns the real cli.ts executable and prints book usage on stderr with exit 2', async () => {
    const dataDir = await tempDir('corvus-cli-book-usage-')
    const { code, stdout, stderr } = await runRealCli(['book'], dataDir)
    expect(code).toBe(2)
    expect(stdout).toBe('')
    expect(stderr).toContain('Usage: corvus book extract')
  })

  it('refuses a database from a newer Corvus in one line, leaving it unchanged', async () => {
    const dataDir = await tempDir('corvus-cli-newer-db-')
    const newer = new DatabaseSync(join(dataDir, 'corvus.db'))
    newer.exec('CREATE TABLE future (id INTEGER PRIMARY KEY); PRAGMA user_version = 999')
    newer.close()

    const { code, stdout, stderr } = await runRealCli(['notebook', 'list'], dataDir)
    expect(code).toBe(1)
    expect(stdout).toBe('')
    expect(stderr.trim().split('\n')).toEqual([
      expect.stringMatching(
        /^Can't open the database in .+: This database was last opened by a newer Corvus \(schema version 999; this Corvus knows up to \d+\)/,
      ),
    ])

    const after = new DatabaseSync(join(dataDir, 'corvus.db'), { readOnly: true })
    expect(after.prepare('PRAGMA user_version').get()).toEqual({ user_version: 999 })
    expect(after.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).toEqual([
      { name: 'future' },
    ])
    after.close()
  })

  it('answers help, version and usage errors without opening or creating the database', async () => {
    const parent = await tempDir('corvus-cli-no-db-')
    const dataDir = join(parent, 'data')

    const [version, help, unknown, noCommand, badFlag] = await Promise.all([
      runRealCli(['--version'], dataDir),
      runRealCli(['help'], dataDir),
      runRealCli(['--notebook', 'nb', 'frobnicate'], dataDir),
      runRealCli([], dataDir),
      runRealCli(['--notebook'], dataDir),
    ])
    expect(version.code).toBe(0)
    const head = (await git(CORVUS_ROOT, 'rev-parse', '--short=7', 'HEAD')).trim()
    expect(version.stdout.trim()).toMatch(new RegExp(`^\\d+\\.\\d+\\.\\d+\\S* \\(${head} `))
    expect(help.code).toBe(0)
    expect(help.stdout).toContain('Usage: corvus <command>')
    expect(unknown.code).toBe(2)
    expect(unknown.stderr).toContain('Unknown command: frobnicate')
    expect(noCommand.code).toBe(2)
    expect(noCommand.stderr).toContain('Usage: corvus <command>')
    expect(badFlag.code).toBe(2)
    expect(badFlag.stderr.trim()).toBe('--notebook needs a notebook id')

    expect(existsSync(dataDir)).toBe(false)
  }, 30_000)

  it('answers version and help even when the database belongs to a newer Corvus', async () => {
    const dataDir = await tempDir('corvus-cli-newer-db-version-')
    const newer = new DatabaseSync(join(dataDir, 'corvus.db'))
    newer.exec('PRAGMA user_version = 999')
    newer.close()

    const [version, help, list] = await Promise.all([
      runRealCli(['version'], dataDir),
      runRealCli(['--help'], dataDir),
      runRealCli(['notebook', 'list'], dataDir),
    ])
    expect(version).toMatchObject({ code: 0, stderr: '' })
    expect(help.code).toBe(0)
    expect(help.stdout).toContain('Usage: corvus <command>')
    expect(list.code).toBe(1)
    expect(list.stderr).toContain("Can't open the database")
  }, 30_000)
})

async function runRealCli(
  args: string[],
  dataDir: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const cliPath = resolve(fileURLToPath(new URL('./cli.ts', import.meta.url)))
  try {
    const res = await promisify(execFile)(process.execPath, [cliPath, ...args], {
      env: {
        PATH: process.env.PATH ?? '',
        CORVUS_DATA_DIR: dataDir,
        // Node prints this for node:sqlite on exits that reach the end of the event loop.
        NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
      },
    })
    return { code: 0, stdout: res.stdout, stderr: res.stderr }
  } catch (err: unknown) {
    const result = { code: -1, stdout: '', stderr: '' }
    if (err && typeof err === 'object') {
      if ('code' in err && typeof err.code === 'number') result.code = err.code
      if ('stdout' in err && typeof err.stdout === 'string') result.stdout = err.stdout
      if ('stderr' in err && typeof err.stderr === 'string') result.stderr = err.stderr
    }
    return result
  }
}
