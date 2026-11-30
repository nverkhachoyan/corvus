import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import type { ExplorerProps } from '../kit/types.ts'
import {
  BLOCK_SIZES,
  type BlockSize,
  blockTradeoffStart,
  computeBlockTradeoff,
  fmtPct,
  fmtSize,
  WORKLOADS,
  type WorkloadPreset,
} from './fsPerf.logic.ts'
import './fs-perf.css'

/**
 * Interactive block-size trade-off explorer for Section 6.5 (Performance
 * Considerations). Shows how changing the filesystem block size trades
 * internal fragmentation (wasted tail space in the last block) against the
 * total number of blocks the filesystem must allocate and track. It starts at the block size and
 * workload its parameters name, e.g. a passage's 4 KiB blocks and 100 KB files.
 */
export function BlockTradeoff({ params }: ExplorerProps) {
  const start = blockTradeoffStart(params)
  const [blockSize, setBlockSize] = useState<BlockSize>(start.blockSize)
  const [workloadId, setWorkloadId] = useState<WorkloadPreset['id']>(start.workloadId)

  const workload = WORKLOADS.find((w) => w.id === workloadId) ?? at(WORKLOADS, 1)
  const stats = computeBlockTradeoff(workload, blockSize)
  const base1k = computeBlockTradeoff(workload, 1024)

  const usedPct = (stats.sampleLastUsed / blockSize) * 100
  const wastePctBar = (stats.sampleLastWasted / blockSize) * 100

  const summary = `Workload ${workload.label} with ${blockSize / 1024} KiB blocks: ${fmtPct(
    stats.wastePct,
  )} internal fragmentation (${fmtSize(stats.wastedBytes)} wasted out of ${fmtSize(
    stats.allocatedBytes,
  )} allocated), requiring ${stats.totalBlocks.toLocaleString()} blocks to track.`

  return (
    <Frame className="fsp" label={summary}>
      <div className="fsp-controls">
        <Segmented
          label="Filesystem block size"
          options={BLOCK_SIZES.map((b) => ({
            value: b,
            label: `${b / 1024} KiB${b === 4096 ? ' (default)' : ''}`,
          }))}
          value={blockSize}
          onChange={setBlockSize}
        />
        <Segmented
          label="File-size workload"
          options={WORKLOADS.map((w) => ({ value: w.id, label: w.label }))}
          value={workloadId}
          onChange={setWorkloadId}
        />
      </div>

      <div className="fsp-pack">
        <p className="fsp-eyebrow">
          Last block of one sample file: {workload.sampleName} →{' '}
          {stats.sampleBlocks.toLocaleString()} {stats.sampleBlocks === 1 ? 'block' : 'blocks'} of{' '}
          {blockSize / 1024} KiB
        </p>
        <div className="fsp-pack-bar" aria-hidden="true">
          <div className="fsp-pack-used" style={{ width: `${usedPct}%` }}>
            {usedPct >= 18 ? `Data: ${stats.sampleLastUsed.toLocaleString()} B` : ''}
          </div>
          {stats.sampleLastWasted > 0 && (
            <div className="fsp-pack-waste" style={{ width: `${wastePctBar}%` }}>
              {wastePctBar >= 20 ? `Wasted: ${stats.sampleLastWasted.toLocaleString()} B` : ''}
            </div>
          )}
        </div>
        <Hint>
          Final block holds {stats.sampleLastUsed.toLocaleString()} B of file data and{' '}
          {stats.sampleLastWasted.toLocaleString()} B of unused tail (internal fragmentation).
        </Hint>
      </div>

      <dl className="fsp-stats" aria-live="polite">
        <div className="fsp-stat">
          <dt>Internal fragmentation</dt>
          <dd>{fmtPct(stats.wastePct)}</dd>
          <small>
            {fmtSize(stats.wastedBytes)} wasted of {fmtSize(stats.allocatedBytes)} allocated
          </small>
        </div>
        <div className="fsp-stat">
          <dt>Actual file data</dt>
          <dd>{fmtSize(stats.actualBytes)}</dd>
          <small>{workload.subtitle}</small>
        </div>
        <div className="fsp-stat">
          <dt>Blocks to allocate &amp; track</dt>
          <dd>{stats.totalBlocks.toLocaleString()}</dd>
          <small>
            {blockSize === 1024
              ? 'Baseline at 1 KiB'
              : `${(base1k.totalBlocks / stats.totalBlocks).toFixed(1)}× fewer than 1 KiB`}
          </small>
        </div>
      </dl>

      <Caption>
        {stats.wastePct >= 20
          ? `At ${blockSize / 1024} KiB, internal fragmentation is heavy (${fmtPct(
              stats.wastePct,
            )}) because most files are smaller than or barely larger than one block.`
          : stats.wastePct <= 2.5
            ? `At ${blockSize / 1024} KiB, internal fragmentation is tiny (${fmtPct(
                stats.wastePct,
              )}), while the filesystem tracks ${(base1k.totalBlocks / stats.totalBlocks).toFixed(
                1,
              )}× fewer blocks than with 1 KiB blocks.`
            : `At ${blockSize / 1024} KiB, waste is moderate (${fmtPct(
                stats.wastePct,
              )}) and block count drops ${(base1k.totalBlocks / stats.totalBlocks).toFixed(
                1,
              )}× compared to 1 KiB blocks.`}
        {blockSize === 8192
          ? ' Note: on Linux x86-64 (4 KiB memory pages), ext4 cannot mount an 8 KiB block filesystem — 8 KiB is shown for comparison and is usable on architectures with larger pages (such as 64 KiB aarch64/ppc64).'
          : ''}
      </Caption>
    </Frame>
  )
}
