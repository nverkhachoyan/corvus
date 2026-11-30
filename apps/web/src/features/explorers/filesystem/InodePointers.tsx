import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at, must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import type { ExplorerProps } from '../kit/types.ts'
import {
  blockLabel,
  DIRECT_COUNT,
  INODE_BLOCK_SIZES,
  inodeGeometry,
  inodePointersStart,
  POINTER_SIZES,
  sizeLabel,
  type ToyPresetFile,
  toyFiles,
  tracePointerPath,
} from './fsLayout.logic.ts'
import './fs-layout.css'

/**
 * Interactive explorer for the inode's 15-pointer block map (Section 6.4, counterpart to
 * Figure 6-7): four fixed files, each reaching one more tier, plus a comparison toggle showing
 * how ext4 reuses the same 60-byte i_block array for extents. It opens on a toy 1 KiB
 * filesystem with 4-byte addresses, or at the block and pointer size its parameters name (the
 * book's 4096 and 4); both can be changed. Files can't be given an arbitrary size, so the
 * chapter's Exercises 1-2 still have to be worked out.
 */
export function InodePointers({ params }: ExplorerProps) {
  const [geometry, setGeometry] = useState(() => inodePointersStart(params))
  const files = toyFiles(geometry)
  const [fileId, setFileId] = useState<ToyPresetFile['id']>('notes')
  const file = files.find((f) => f.id === fileId) ?? at(files, 1)
  const [targetIndex, setTargetIndex] = useState<number>(file.targets.length - 1)
  const target = file.targets[targetIndex] ?? at(file.targets, file.targets.length - 1)
  const [showExtents, setShowExtents] = useState(false)
  const block = blockLabel(geometry.blockBytes)

  const selectFile = (next: ToyPresetFile) => {
    setFileId(next.id)
    setTargetIndex(next.targets.length - 1)
  }

  const trace = tracePointerPath(target.block, geometry)

  const slotUsed = (slot: number): boolean => {
    if (slot < DIRECT_COUNT) return slot < file.blocks
    if (slot === 12) return file.blocks > DIRECT_COUNT
    if (slot === 13) return file.blocks > geometry.singleLimit
    return file.blocks > geometry.doubleLimit
  }

  const summary = showExtents
    ? `Ext4 extent comparison for ${file.name} on ${block} blocks (${file.sizeLabel}, ${file.blocks.toLocaleString()} blocks): ${file.ext4Note}`
    : `Inode pointer trace on ${block} blocks with ${geometry.ptrBytes}-byte addresses for ${file.name} (${file.sizeLabel}) reading logical block ${target.block.toLocaleString()}: uses i_block[${trace.inodeSlot}] (${trace.tier}), ${trace.pointerBlockReads} indirect pointer block reads and ${trace.totalBlockReadsAfterInode} total block reads after the inode.`
  const p = geometry.perBlock
  const eyebrow = `Inside the inode: i_block[0..14] — ${geometry.blockBytes}-byte blocks (${p.toLocaleString()} ${geometry.ptrBytes}-byte addresses per indirect block)`
  const tiers =
    `With ${block} blocks and ${geometry.ptrBytes}-byte addresses (${p.toLocaleString()} per indirect block): ` +
    `direct covers blocks 0–11 (${sizeLabel(DIRECT_COUNT * geometry.blockBytes)}), ` +
    `single-indirect covers 12–${(geometry.singleLimit - 1).toLocaleString()} (+${sizeLabel(p * geometry.blockBytes)}), ` +
    `double-indirect covers ${geometry.singleLimit.toLocaleString()}–${(geometry.doubleLimit - 1).toLocaleString()} (+${sizeLabel(p * p * geometry.blockBytes)}), ` +
    `and triple-indirect adds ${sizeLabel(p ** 3 * geometry.blockBytes)} more. Real ext4 defaults to 4 KiB blocks and extent trees.`

  return (
    <Frame className="fsl" label={summary}>
      <div className="fsl-head">
        <Segmented
          label="Block size"
          options={INODE_BLOCK_SIZES.map((b) => ({ value: b, label: blockLabel(b) }))}
          value={geometry.blockBytes}
          onChange={(b) => setGeometry(inodeGeometry(b, geometry.ptrBytes))}
        />
        <Segmented
          label="Block address size"
          options={POINTER_SIZES.map((b) => ({ value: b, label: `${b} bytes` }))}
          value={geometry.ptrBytes}
          onChange={(b) => setGeometry(inodeGeometry(geometry.blockBytes, b))}
        />
        <Segmented
          label={`File on a ${block} filesystem`}
          options={files.map((f) => ({ value: f.id, label: `${f.name} (${f.sizeLabel})` }))}
          value={file.id}
          onChange={(fileId) =>
            selectFile(
              must(
                files.find((f) => f.id === fileId),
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
          <p className="fsl-eyebrow">{eyebrow}</p>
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
            options={file.targets.map((t, i) => ({ value: i, label: t.label }))}
            value={Math.min(targetIndex, file.targets.length - 1)}
            onChange={setTargetIndex}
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
            {file.name} ({file.blocks.toLocaleString()} contiguous {block} blocks): {file.ext4Note}{' '}
            Any block of the file is found with <strong>0 extra metadata block reads</strong> once
            the inode is in memory. (A badly fragmented file with more than 4 extents grows an
            extent tree outside the inode.)
          </Caption>
        </>
      )}

      <Hint>{tiers}</Hint>
    </Frame>
  )
}
