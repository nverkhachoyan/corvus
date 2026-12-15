const GUARDED = ['error', 'warn'] as const

type GuardedMethod = (typeof GUARDED)[number]
type ConsoleLike = Pick<Console, GuardedMethod>

function describeArg(arg: unknown): string {
  if (typeof arg === 'string') return arg
  if (arg instanceof Error) return arg.stack ?? `${arg.name}: ${arg.message}`
  try {
    return JSON.stringify(arg) ?? String(arg)
  } catch {
    return String(arg)
  }
}

/** React and libraries format their warnings printf-style ("Each child ... %s"). */
export function formatConsoleArgs(args: readonly unknown[]): string {
  const [first, ...rest] = args
  if (typeof first !== 'string') return args.map(describeArg).join(' ')
  const remaining = [...rest]
  const message = first.replace(/%[sdifoOc%]/g, (token) => {
    if (token === '%%') return '%'
    if (remaining.length === 0) return token
    const value = remaining.shift()
    return token === '%c' ? '' : describeArg(value)
  })
  return [message, ...remaining.map(describeArg)].join(' ')
}

/**
 * Records console.error and console.warn calls (still printing them) until `stop`. A test that
 * expects one mocks that method itself, which replaces the recorder for the test.
 */
export function guardConsole(target: ConsoleLike = console): { stop(): string[] } {
  const messages: string[] = []
  const originals = GUARDED.map((method) => [method, target[method]] as const)
  for (const [method, original] of originals) {
    target[method] = (...args: unknown[]) => {
      messages.push(`console.${method}: ${formatConsoleArgs(args)}`)
      original.apply(target, args)
    }
  }
  return {
    stop() {
      for (const [method, original] of originals) target[method] = original
      return messages.splice(0)
    },
  }
}
