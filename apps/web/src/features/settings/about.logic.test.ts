import type { BuildDto, WebBuild } from '@corvus/shared/build'
import { withTimeZone } from '@corvus/testing/time'
import { describe, expect, it } from 'vitest'
import { commitView, formatCommitDate, staleWebNote } from './about.logic.ts'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

function server(hash: string | null): BuildDto {
  return {
    version: '0.1.0',
    commit: hash ? { hash, date: null, dirty: false } : null,
    startedAt: '2026-12-14T21:40:00.000Z',
  }
}

function web(hash: string | null): WebBuild {
  return { commit: hash ? { hash, date: null, dirty: false } : null, builtAt: 'x' }
}

describe('staleWebNote', () => {
  it('speaks up only when both commits are known and differ', () => {
    expect(staleWebNote(server(A), web(B))).toBe(
      'This page was built from bbbbbbb, but the server runs aaaaaaa. Run pnpm build, then reload.',
    )
    expect(staleWebNote(server(A), web(A))).toBeNull()
    expect(staleWebNote(server(A), web(null))).toBeNull()
    expect(staleWebNote(server(null), web(B))).toBeNull()
    expect(staleWebNote(server(A), null)).toBeNull()
    expect(staleWebNote(undefined, web(B))).toBeNull()
  })
})

describe('commitView', () => {
  it('shortens and links the commit, or gives null when it is unknown', () => {
    expect(commitView(server(A))).toEqual({
      hash: A,
      short: 'aaaaaaa',
      url: `https://github.com/nverkhachoyan/corvus/commit/${A}`,
      date: null,
      dirty: false,
    })
    expect(commitView(server(null))).toBeNull()
    expect(commitView(undefined)).toBeNull()
  })
})

describe('formatCommitDate', () => {
  it('formats a date and refuses garbage', () => {
    const commit = '2026-12-14T13:38:02-08:00'
    expect(withTimeZone('America/Los_Angeles', () => formatCommitDate(commit, 'en-US'))).toBe(
      'Dec 14, 2026',
    )
    expect(withTimeZone('Asia/Kolkata', () => formatCommitDate(commit, 'en-US'))).toBe(
      'Dec 15, 2026',
    )
    expect(formatCommitDate('not a date')).toBeNull()
  })
})
