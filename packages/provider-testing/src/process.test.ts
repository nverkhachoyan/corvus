import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { isProcessAlive, readArgv, readPrompt, waitForFile } from './process.ts'

describe('process helpers', () => {
  it('checks process liveness for current process and impossible pid', () => {
    expect(isProcessAlive(process.pid)).toBe(true)
    expect(isProcessAlive(999_999_999)).toBe(false)
  })

  it('waits for a non-empty file and times out when absent', async () => {
    const dir = await tempDir('corvus-pt-wait-')
    const target = join(dir, 'ready.txt')
    setTimeout(() => {
      void writeFile(target, 'ok\n', 'utf8')
    }, 30)
    expect(await waitForFile(target, 1_000)).toBe('ok\n')

    await expect(waitForFile(join(dir, 'missing.txt'), 60)).rejects.toThrow(/Timed out/)
  })

  it('reads recorded argv JSON and stdin prompt', async () => {
    const dir = await tempDir('corvus-pt-argv-')
    const argvFile = join(dir, 'argv.json')
    await writeFile(argvFile, JSON.stringify(['--flag', 'val']), 'utf8')
    await writeFile(`${argvFile}.stdin`, 'hello prompt', 'utf8')

    expect(await readArgv(argvFile)).toEqual(['--flag', 'val'])
    expect(await readPrompt(argvFile)).toBe('hello prompt')

    const badFile = join(dir, 'bad.json')
    await writeFile(badFile, JSON.stringify([1, 2]), 'utf8')
    await expect(readArgv(badFile)).rejects.toThrow(/Expected string\[\]/)
  })
})
