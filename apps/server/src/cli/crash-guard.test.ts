import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { guardCrashes } from './crash-guard.ts'

function fakeHost() {
  const events = new EventEmitter()
  const exit = vi.fn<(code: number) => void>()
  return { events, exit, host: Object.assign(events, { exit }) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('guardCrashes', () => {
  it('logs an unhandled rejection and keeps going', () => {
    const { host, exit } = fakeHost()
    const log = vi.fn<(line: string) => void>()
    const stop = vi.fn<() => void>()
    guardCrashes(host, { log, stop })

    host.emit('unhandledRejection', new Error('lost write'))
    host.emit('unhandledRejection', 'plain reason')

    expect(log).toHaveBeenCalledTimes(2)
    expect(log.mock.calls[0]?.[0]).toMatch(
      /^corvus: a background task failed \(a bug; the server keeps running\): Error: lost write\n\s+at /,
    )
    expect(log.mock.calls[1]?.[0]).toMatch(/: plain reason$/)
    expect(stop).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
  })

  it('stops on an uncaught exception and forces the exit if shutdown hangs', () => {
    vi.useFakeTimers()
    const { host, exit } = fakeHost()
    const log = vi.fn<(line: string) => void>()
    const stop = vi.fn<() => void>()
    guardCrashes(host, { log, stop, graceMs: 5000 })

    host.emit('uncaughtException', new TypeError('boom'))

    expect(log.mock.calls[0]?.[0]).toMatch(
      /^corvus: unexpected error, stopping the server: TypeError: boom/,
    )
    expect(stop).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(4999)
    expect(exit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('exits at once on a second uncaught exception during shutdown', () => {
    const { host, exit } = fakeHost()
    const stop = vi.fn<() => void>()
    guardCrashes(host, { log: () => {}, stop })

    host.emit('uncaughtException', new Error('first'))
    expect(exit).not.toHaveBeenCalled()
    host.emit('uncaughtException', new Error('second'))

    expect(exit).toHaveBeenCalledWith(1)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('removes its listeners when released', () => {
    const { host, events } = fakeHost()
    const release = guardCrashes(host, { log: () => {}, stop: () => {} })
    expect(events.listenerCount('unhandledRejection')).toBe(1)
    expect(events.listenerCount('uncaughtException')).toBe(1)

    release()

    expect(events.listenerCount('unhandledRejection')).toBe(0)
    expect(events.listenerCount('uncaughtException')).toBe(0)
  })
})
