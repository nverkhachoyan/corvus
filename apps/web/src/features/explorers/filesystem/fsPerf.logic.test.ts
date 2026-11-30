import { describe, expect, it } from 'vitest'
import { at } from '../kit/lookup.ts'
import {
  blockTradeoffStart,
  computeBlockTradeoff,
  simulateDirectoryRead,
  WORKLOADS,
} from './fsPerf.logic.ts'

// The numbers the guide's "Things to try" quote for the Performance section's explorers.
describe('simulateDirectoryRead', () => {
  it('moves the arm 306 tracks with one inode table and 41 with block groups', () => {
    const single = simulateDirectoryRead('single-table', false, 'hdd')
    const grouped = simulateDirectoryRead('block-groups', false, 'hdd')
    expect(single.totalTracksMoved).toBe(306)
    expect(single.totalSeekMs.toFixed(1)).toBe('149.3')
    expect(single.totalRotationMs.toFixed(1)).toBe('50.0')
    expect(grouped.totalTracksMoved).toBe(41)
    expect(grouped.totalSeekMs.toFixed(1)).toBe('56.6')
  })

  it('has no mechanical cost on an SSD', () => {
    expect(simulateDirectoryRead('single-table', false, 'ssd').totalOverheadMs).toBe(0)
  })
})

describe('computeBlockTradeoff', () => {
  it('wastes 63.4% of 4 KiB blocks on tiny files and 12.7% on source files', () => {
    expect(computeBlockTradeoff(at(WORKLOADS, 0), 4096).wastePct.toFixed(1)).toBe('63.4')
    expect(computeBlockTradeoff(at(WORKLOADS, 1), 4096).wastePct.toFixed(1)).toBe('12.7')
  })
})

describe('blockTradeoffStart', () => {
  it('starts at the preset block size and workload', () => {
    expect(blockTradeoffStart({ blockSize: '1024', workload: 'medium' })).toEqual({
      blockSize: 1024,
      workloadId: 'medium',
    })
  })

  it('falls back to 4 KiB and small files', () => {
    expect(blockTradeoffStart({})).toEqual({ blockSize: 4096, workloadId: 'small' })
    expect(blockTradeoffStart({ blockSize: '3000', workload: 'huge' })).toEqual({
      blockSize: 4096,
      workloadId: 'small',
    })
  })
})
