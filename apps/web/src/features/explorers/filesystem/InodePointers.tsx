import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at, must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import {
  DIRECT_COUNT,
  DOUBLE_LIMIT,
  SINGLE_LIMIT,
  TOY_BLOCK_BYTES,
  TOY_FILES,
  TOY_PTRS_PER_BLOCK,
  type ToyPresetFile,
  tracePointerPath,
} from './fsLayout.logic.ts'
import './fs-layout.css'

/**
 * Interactive explorer for the inode's 15-pointer block map (Section 6.4,
 * counterpart to Figure 6-7) using four fixed preset files on a TOY 1 KiB
 * filesystem (256 pointers per indirect block), plus a comparison toggle
 * showing how ext4 reuses the same 60-byte i_block array for extents.
 *
 * Strictly avoids taking arbitrary file sizes or block sizes (Ex. 1-2).
 */
export function InodePointers() {
  const [fileId, setFileId] = useState<ToyPresetFile['id']>('notes')
  const file = TOY_FILES.find((f) => f.id === fileId) ?? at(TOY_FILES, 1)
  const [targetBlock, setTargetBlock] = useState<number>(
    at(file.targets, file.targets.length - 1).block,
  )
  const [showExtents, setShowExtents] = useState(false)

  const selectFile = (next: ToyPresetFile) => {
    setFileId(next.id)
    setTargetBlock(at(next.targets, next.targets.length - 1).block)
  }

  const trace = tracePointerPath(targetBlock)

  const slotUsed = (slot: number): boolean => {
    if (slot < DIRECT_COUNT) return slot < file.blocks
    if (slot === 12) return file.blocks > DIRECT_COUNT
    if (slot === 13) return file.blocks > SINGLE_LIMIT
    return file.blocks > DOUBLE_LIMIT
  }

  const summary = showExtents
    ? `Ext4 extent comparison for toy 1 KiB file ${file.name} (${file.sizeLabel}, ${file.blocks.toLocaleString()} blocks): ${file.ext4Note}`
    : `Toy 1 KiB inode pointer trace for ${file.name} (${file.sizeLabel}) reading logical block ${targetBlock.toLocaleString()}: uses i_block[${trace.inodeSlot}] (${trace.tier}), ${trace.pointerBlockReads} indirect pointer block reads and ${trace.totalBlockReadsAfterInode} total block reads after the inode.`

  return (
    <Frame className="fsl" label={summary}>
      <div className="fsl-head">
        <Segmented
          label="Toy file on a 1 KiB filesystem"
          options={TOY_FILES.map((f) => ({ value: f.id, label: `${f.name} (${f.sizeLabel})` }))}
          value={file.id}
          onChange={(fileId) =>
            selectFile(
              must(
                TOY_FILES.find((f) => f.id === fileId),
                'file',
              ),
            )
          }
        />
        <label className="xk-check">
          <input
            type="checkbox"
            checked={showExtents}
            onChange={(e) => setShowExtents(e.target.checked)}
          />
          Compare ext4 extents (60 B)
        </label>
      </div>

      {!showExtents ? (
        <>
          <p className="fsl-eyebrow">
            Inside the inode: i_block[0..14] (15 × 4-byte pointers = 60 bytes) — toy{' '}
            {TOY_BLOCK_BYTES}-byte blocks ({TOY_PTRS_PER_BLOCK} pointers/block)
          </p>
          <ol className="fsi-slots" aria-label="15 block pointer slots in inode.i_block">
            {Array.from({ length: 15 }, (_, slot) => {
              const used = slotUsed(slot)
              const isInd = slot >= 12
              const hit = slot === trace.inodeSlot
              const tag = slot < 12 ? `D${slot}` : slot === 12 ? '1×' : slot === 13 ? '2×' : '3×'
              return (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: i_block slot numbers are the identity
                  key={slot}
                  className={`fsi-slot${used ? ' used' : ''}${isInd ? ' indirect' : ''}${hit ? ' hit' : ''}`}
                >
                  <span>[{slot}]</span>
                  <small>{tag}</small>
                </li>
              )
            })}
          </ol>

          <Segmented
            label={`Logical block of ${file.name} to trace`}
            options={file.targets.map((target) => ({ value: target.block, label: target.label }))}
            value={targetBlock}
            onChange={setTargetBlock}
            className="fsi-targets"
          />

          <ol className="fsi-chain" aria-label="Pointer lookup chain">
            {trace.hops.map((h, idx) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: hops of one trace, in order
              <li key={h.title + idx} className="fsi-step">
                {idx > 0 && (
                  <span className="fsi-arrow" aria-hidden="true">
                    →
                  </span>
                )}
                <div className="fsi-hop" data-kind={h.kind}>
                  <p className="fsi-hop-title">{h.title}</p>
                  <p className="fsi-hop-slot">{h.slotText}</p>
                  <p className="fsi-hop-detail">{h.detail}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="fsi-metrics" aria-live="polite">
            <span>
              <strong>Tier:</strong> {trace.tier}
            </span>
            <span>
              <strong>Extra pointer-block reads:</strong> {trace.pointerBlockReads}
            </span>
            <span>
              <strong>Total disk reads (inode already in memory):</strong>{' '}
              {trace.totalBlockReadsAfterInode}
            </span>
          </div>
        </>
      ) : (
        <>
          <p className="fsl-eyebrow">
            Same 60-byte i_block field in ext4: 12 B extent header + 4 × 12 B inline extents
            (contiguous {file.name})
          </p>
          <div className="fsi-extent-box">
            <div className="fsi-ext-cell hdr">
              <strong>Header (12 B)</strong>
              <code>eh_entries = {file.ext4Extents}</code>
              <code>eh_depth = 0</code>
            </div>
            {[0, 1, 2, 3].map((slot) => {
              const active = slot < file.ext4Extents
              const startBlock = slot * 32_768
              const len = active ? Math.min(32_768, file.blocks - startBlock) : 0
              return (
                <div key={slot} className={`fsi-ext-cell${active ? ' used' : ''}`}>
                  <strong>Extent {slot + 1} (12 B)</strong>
                  {active ? (
                    <>
                      <code>ee_block = {startBlock.toLocaleString()}</code>
                      <code>ee_len = {len.toLocaleString()}</code>
                    </>
                  ) : (
                    <code>unused</code>
                  )}
                </div>
              )
            })}
          </div>
          <Caption>
            {file.name} ({file.blocks.toLocaleString()} contiguous 1 KiB blocks): {file.ext4Note}{' '}
            Any block of the file is found with <strong>0 extra metadata block reads</strong> once
            the inode is in memory. (A badly fragmented file with more than 4 extents grows an
            extent tree outside the inode.)
          </Caption>
        </>
      )}

      <Hint>
        Toy 1 KiB-block example (256 four-byte addresses per indirect block): direct covers blocks
        0–11 (12 KiB), single-indirect covers 12–267 (+256 KiB), double-indirect covers 268–65,803
        (+64 MiB), and triple-indirect covers up to 16,843,019 (~16 GiB). Real ext4 defaults to 4
        KiB blocks and extent trees.
      </Hint>
    </Frame>
  )
}
