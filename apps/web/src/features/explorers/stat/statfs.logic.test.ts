import { describe, expect, it } from 'vitest'
import { at } from '../kit/lookup.ts'
import { BOOK_FSID, humanBytes, MOUNTS, usageOf } from './statfs.logic.ts'

describe('usageOf', () => {
  const root = at(MOUNTS, 0)
  const dev = at(MOUNTS, 1)
  const proc = at(MOUNTS, 2)

  it('works out df numbers for the root btrfs mount', () => {
    const u = usageOf(root)
    expect(u.totalBytes).toBe(1021431513088)
    expect(u.usedBytes).toBe(28049670144)
    expect(u.availBytes).toBe(991149834240)
    expect(u.usedBlocks).toBe(6848064)
    expect(u.reservedBlocks).toBe(544924)
    expect(u.pct1).toBe('2.8')
    expect(humanBytes(u.totalBytes)).toBe('951.3 GiB')
    expect(humanBytes(u.usedBytes)).toBe('26.1 GiB')
    expect(humanBytes(u.availBytes)).toBe('923.1 GiB')
    expect(humanBytes(u.reservedBytes)).toBe('2.1 GiB')
  })

  it('handles an empty tmpfs and a proc mount with no blocks', () => {
    expect(usageOf(dev).pct1).toBe('0.0')
    expect(humanBytes(usageOf(dev).totalBytes)).toBe('4.0 MiB')
    expect(dev.files - dev.ffree).toBe(959)
    expect(usageOf(proc).pct1).toBeNull()
  })

  it('keeps magic numbers, fsid and block sizes consistent', () => {
    expect(BOOK_FSID.low + BOOK_FSID.high).toBe(BOOK_FSID.printed)
    expect(root.magicText).toBe('0x9123683e')
    expect(dev.magicText).toBe('0x01021994')
    expect(proc.magicText).toBe('0x9fa0')
    expect(Number(dev.magicText)).toBe(dev.magic)
    for (const mount of MOUNTS) {
      expect(mount.frsize).toBe(4096)
      expect(mount.bsize).toBe(mount.frsize)
    }
  })
})
