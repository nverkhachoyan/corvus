import { describe, expect, it } from 'vitest'
import { at } from '../kit/lookup.ts'
import { allocatedBytes, follows, previewLines, SCENARIOS } from './splStat.logic.ts'

describe('spl_stat scenarios', () => {
  const ls = at(SCENARIOS, 0)
  const sh = at(SCENARIOS, 1)
  const uptime = at(SCENARIOS, 2)

  it('keeps the measured sizes of /bin/sh and its target', () => {
    expect(sh.alone.size).toBe(4)
    expect(sh.followed?.size).toBe(1543096)
    expect(allocatedBytes(sh.alone)).toBe(4096)
    expect(uptime.alone.birth).toBe(false)
  })

  it('follows a link only with -L', () => {
    expect(follows(ls, true)).toBe(false)
    expect(follows(sh, true)).toBe(true)
    expect(follows(sh, false)).toBe(false)
  })

  it('previews the lines spl_stat prints', () => {
    const alone = previewLines(sh, false)
    expect(at(alone, 0).value).toBe('/bin/sh -> bash')
    expect(at(alone, 1).value).toBe('4')
    expect(at(alone, 5).value).toBe('returned')
    const followed = previewLines(sh, true)
    expect(at(followed, 0).value).toBe('/bin/sh')
    expect(at(followed, 1).value).toBe('1543096')
    expect(at(followed, 6).value).toBe('-rwxr-xr-x')
    const up = previewLines(uptime, false)
    expect(at(up, 3).value).toBe('1024')
    expect(at(up, 5).value).toBe('not returned')
    expect(at(previewLines(ls, true), 1).value).toBe(at(previewLines(ls, false), 1).value)
  })
})
