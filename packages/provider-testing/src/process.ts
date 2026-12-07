import { readFile } from 'node:fs/promises'

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function waitForFile(filePath: string, timeoutMs = 3_000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const text = await readFile(filePath, 'utf8')
      if (text.trim().length > 0) return text
    } catch {
      // Retry until the child process writes the file.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Timed out waiting for ${filePath}`)
}

export function readPrompt(argvFile: string): Promise<string> {
  return readFile(`${argvFile}.stdin`, 'utf8')
}

export async function readArgv(filePath: string): Promise<string[]> {
  const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'))
  if (!Array.isArray(parsed) || !parsed.every((item): item is string => typeof item === 'string')) {
    throw new Error(`Expected string[] in ${filePath}`)
  }
  return parsed
}
