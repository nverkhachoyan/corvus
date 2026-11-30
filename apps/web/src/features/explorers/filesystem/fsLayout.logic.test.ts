import { describe, expect, it } from 'vitest'
import {
  inodeGeometry,
  inodePointersStart,
  sizeLabel,
  TOY_GEOMETRY,
  toyFiles,
  tracePointerPath,
} from './fsLayout.logic.ts'

describe('inodeGeometry', () => {
  it('keeps the toy 1 KiB filesystem the explorer opened on before', () => {
    expect(TOY_GEOMETRY).toMatchObject({
      perBlock: 256,
      singleLimit: 268,
      doubleLimit: 65_804,
      tripleLimit: 16_843_020,
    })
    expect(toyFiles(TOY_GEOMETRY).map((f) => [f.name, f.sizeLabel, f.blocks])).toEqual([
      ['hello.c', '6 KiB', 6],
      ['notes.txt', '20 KiB', 20],
      ['image.ppm', '300 KiB', 300],
      ['backup.tar', '70 MiB', 71_680],
    ])
  })

  it('gives the book’s limits at 4096-byte blocks and 4-byte addresses', () => {
    const g = inodeGeometry(4096, 4)
    expect(g.perBlock).toBe(1024)
    // 48 KiB direct, then +4 MiB, +4 GiB and +4 TiB, as the passage works out.
    expect(sizeLabel(12 * 4096)).toBe('48 KiB')
    expect(sizeLabel(g.perBlock * 4096)).toBe('4 MiB')
    expect(sizeLabel(g.perBlock ** 2 * 4096)).toBe('4 GiB')
    expect(sizeLabel(g.perBlock ** 3 * 4096)).toBe('4 TiB')
    expect(g.singleLimit).toBe(1036)
  })

  it('sizes each file to reach its tier at any geometry', () => {
    for (const g of [inodeGeometry(1024, 8), inodeGeometry(2048, 4), inodeGeometry(4096, 4)]) {
      const tiers = toyFiles(g).map((f) => tracePointerPath(f.blocks - 1, g).tier)
      expect(tiers).toEqual(['direct', 'single', 'double', 'triple'])
      for (const f of toyFiles(g)) {
        for (const t of f.targets) expect(t.block).toBeLessThan(f.blocks)
      }
    }
  })
})

describe('tracePointerPath', () => {
  it('counts the reads and indexes each indirect block', () => {
    const g = inodeGeometry(4096, 4)
    const trace = tracePointerPath(g.doubleLimit + 1024 * 1024 + 1024 + 3, g)
    expect(trace).toMatchObject({ tier: 'triple', inodeSlot: 14, totalBlockReadsAfterInode: 4 })
    expect(trace.hops.map((h) => h.slotText)).toEqual([
      'i_block[14] (triple-indirect)',
      'entry [1] of 1,024',
      'entry [1] of 1,024',
      'entry [3] of 1,024',
      '4 KiB data block',
    ])
    expect(tracePointerPath(5, g).totalBlockReadsAfterInode).toBe(1)
  })
})

describe('inodePointersStart', () => {
  it('starts at the preset sizes, else the toy filesystem', () => {
    expect(inodePointersStart({ blockSize: '4096', pointerSize: '4' }).perBlock).toBe(1024)
    expect(inodePointersStart({})).toEqual(TOY_GEOMETRY)
    expect(inodePointersStart({ blockSize: '999', pointerSize: '3' })).toEqual(TOY_GEOMETRY)
  })
})
