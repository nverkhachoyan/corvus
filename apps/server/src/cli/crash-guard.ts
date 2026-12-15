type CrashListener = (reason: unknown) => void

export type CrashHost = {
  on(event: 'unhandledRejection' | 'uncaughtException', listener: CrashListener): unknown
  off(event: 'unhandledRejection' | 'uncaughtException', listener: CrashListener): unknown
  exit(code: number): void
}

type GuardOptions = {
  log: (line: string) => void
  stop: () => void
  graceMs?: number
}

function describeReason(reason: unknown): string {
  if (reason instanceof Error) return reason.stack ?? `${reason.name}: ${reason.message}`
  return String(reason)
}

// A rejection nobody awaited would otherwise end the server; an uncaught exception
// still ends it, but through the normal shutdown so child processes are stopped.
export function guardCrashes(host: CrashHost, opts: GuardOptions): () => void {
  let stopping = false
  const onRejection: CrashListener = (reason) => {
    opts.log(
      `corvus: a background task failed (a bug; the server keeps running): ${describeReason(reason)}`,
    )
  }
  const onException: CrashListener = (err) => {
    opts.log(`corvus: unexpected error, stopping the server: ${describeReason(err)}`)
    if (stopping) {
      host.exit(1)
      return
    }
    stopping = true
    setTimeout(() => host.exit(1), opts.graceMs ?? 10_000).unref()
    opts.stop()
  }
  host.on('unhandledRejection', onRejection)
  host.on('uncaughtException', onException)
  return () => {
    host.off('unhandledRejection', onRejection)
    host.off('uncaughtException', onException)
  }
}
