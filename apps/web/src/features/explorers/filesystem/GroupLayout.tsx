import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import {
  firstBackupGroup,
  type GroupPartId,
  hasSuperblockCopy,
  type LayoutMode,
  partsForGroup,
  superblockCopyCount,
  TOY_GROUP_COUNT,
  toyBitmapSlice,
} from './fsLayout.logic.ts'
import './fs-layout.css'

/**
 * Interactive explorer for the ext2/3/4 partition and block-group layout
 * (Section 6.4, counterpart to Figure 6-6). Lets the reader compare classic
 * rev-0 (backups in every group) against modern sparse_super (groups 0, 1,
 * 3, 5, 7, 9), inspect every part of a block group including toy 16-bit
 * bitmap slices, and simulate primary superblock damage.
 */
export function GroupLayout() {
  const [mode, setMode] = useState<LayoutMode>('sparse')
  const [group, setGroup] = useState(0)
  const [partId, setPartId] = useState<GroupPartId>('superblock')
  const [sbDamaged, setSbDamaged] = useState(false)

  const parts = partsForGroup(group, mode)
  const selectedPart = parts.find((p) => p.id === partId) ?? at(parts, 0)
  const backupCount = superblockCopyCount(mode)
  const fallback = firstBackupGroup(mode)

  const selectGroup = (g: number) => {
    setGroup(g)
    const nextParts = partsForGroup(g, mode)
    if (!nextParts.some((p) => p.id === partId)) {
      setPartId(at(nextParts, 0).id)
    }
  }

  const switchMode = (m: LayoutMode) => {
    setMode(m)
    const nextParts = partsForGroup(group, m)
    if (!nextParts.some((p) => p.id === partId)) {
      setPartId(at(nextParts, 0).id)
    }
  }

  const summary = `Toy 10-group ext partition in ${
    mode === 'sparse' ? 'modern sparse_super' : 'classic rev-0'
  } mode, ${backupCount} of ${TOY_GROUP_COUNT} groups hold superblock copies; inspecting Group ${group}, ${
    selectedPart.label
  }${sbDamaged ? `; primary superblock damaged, fallback is Group ${fallback}` : ''}.`

  return (
    <Frame className="fsl" label={summary}>
      <div className="fsl-head">
        <Segmented
          label="Superblock backups"
          options={[
            { value: 'book', label: 'Book / ext2 rev 0 (every group)' },
            { value: 'sparse', label: 'Modern sparse_super (0, 1, 3, 5, 7, 9)' },
          ]}
          value={mode}
          onChange={switchMode}
        />

        <button
          type="button"
          className={sbDamaged ? 'btn btn--danger' : 'btn btn--stop'}
          aria-pressed={sbDamaged}
          onClick={() => {
            const next = !sbDamaged
            setSbDamaged(next)
            if (next) {
              setGroup(fallback)
              setPartId('superblock')
            }
          }}
        >
          {sbDamaged ? 'Restore Group 0 superblock' : 'Corrupt Group 0 superblock'}
        </button>
      </div>

      <p className="fsl-eyebrow">
        Partition overview — 10 toy block groups ({backupCount} hold superblock + GDT copies)
      </p>
      <fieldset className="fsl-part-strip">
        <legend className="xk-visually-hidden">Block groups 0 through 9</legend>
        {Array.from({ length: TOY_GROUP_COUNT }, (_, g) => {
          const hasSb = hasSuperblockCopy(g, mode)
          const isDamaged = sbDamaged && g === 0
          const isFallback = sbDamaged && g === fallback
          return (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the group number is the identity
              key={g}
              type="button"
              className={`fsl-tile fsl-grp-btn${group === g ? ' active' : ''}${isDamaged ? ' damaged' : ''}${
                isFallback ? ' fallback' : ''
              }`}
              aria-pressed={group === g}
              onClick={() => selectGroup(g)}
            >
              <strong>Grp {g}</strong>
              <span className={`fsl-grp-badge${!hasSb && !isDamaged ? ' muted' : ''}`}>
                {isDamaged ? 'SB bad' : hasSb ? (g === 0 ? 'Primary' : 'SB+GDT') : 'No SB'}
              </span>
            </button>
          )
        })}
      </fieldset>

      <p className="fsl-eyebrow">
        Inside Block Group {group} —{' '}
        {hasSuperblockCopy(group, mode) ? 'has superblock & GDT' : 'starts straight at bitmaps'}
      </p>
      <fieldset className="fsl-group-bar">
        <legend className="xk-visually-hidden">Parts of block group {group}</legend>
        {parts.map((p) => (
          <button
            key={p.id}
            type="button"
            data-tone={p.tone}
            className={`fsl-tile fsl-part-btn${selectedPart.id === p.id ? ' active' : ''}`}
            aria-pressed={selectedPart.id === p.id}
            onClick={() => setPartId(p.id)}
          >
            <strong>{p.short}</strong>
            <small>{p.sizeNote}</small>
          </button>
        ))}
      </fieldset>

      <div className="fsl-inspector">
        <div>
          <h4>{selectedPart.label}</h4>
          <p>{selectedPart.role}</p>
          <p className="fsl-real">{selectedPart.realDetails}</p>
        </div>

        <div className="fsl-subbox">
          {selectedPart.id === 'block-bitmap' || selectedPart.id === 'inode-bitmap' ? (
            <>
              <p className="fsl-subbox-title">
                Toy 16-bit slice (
                {selectedPart.id === 'block-bitmap' ? 'blocks 0–15' : 'inodes in this group'})
              </p>
              <div className="fsl-bits">
                {toyBitmapSlice(group, selectedPart.id, mode).map((b) => (
                  <span
                    key={b.index}
                    className={`fsl-bit ${b.used ? 'used' : 'free'}`}
                    title={`${b.label}: ${b.used ? '1 (in use)' : '0 (free)'} — ${b.note}`}
                  >
                    <strong>{b.used ? '1' : '0'}</strong>
                    <small>{b.label}</small>
                  </span>
                ))}
              </div>
              <Hint>
                1 = in use, 0 = free.{' '}
                {selectedPart.id === 'inode-bitmap' && group === 0
                  ? 'Inode #2 is the root directory (/); there is no inode 0.'
                  : 'Real 4 KiB bitmaps hold 32,768 bits in one block.'}
              </Hint>
            </>
          ) : selectedPart.id === 'superblock' ? (
            <>
              <p className="fsl-subbox-title">Real ext4 default superblock values (4 KiB blocks)</p>
              <dl className="fsl-kv">
                <dt>s_magic</dt>
                <dd>0xEF53 (ext2 / ext3 / ext4)</dd>
                <dt>offset</dt>
                <dd>byte 1,024 from start of partition</dd>
                <dt>block size</dt>
                <dd>4,096 B (default)</dd>
                <dt>s_blocks_per_group</dt>
                <dd>32,768 blocks (128 MiB / group)</dd>
                <dt>s_inode_size</dt>
                <dd>128 B (ext2/3) · 256 B (ext4 default)</dd>
              </dl>
            </>
          ) : selectedPart.id === 'gdt' ? (
            <>
              <p className="fsl-subbox-title">Descriptor entry for Group {group} (fields)</p>
              <dl className="fsl-kv">
                <dt>bg_block_bitmap</dt>
                <dd>starting block of Group {group}&apos;s block bitmap</dd>
                <dt>bg_inode_bitmap</dt>
                <dd>starting block of Group {group}&apos;s inode bitmap</dd>
                <dt>bg_inode_table</dt>
                <dd>starting block of Group {group}&apos;s inode table</dd>
                <dt>bg_free_blocks_count</dt>
                <dd>free blocks left in Group {group}</dd>
                <dt>bg_free_inodes_count</dt>
                <dd>free inodes left in Group {group}</dd>
              </dl>
            </>
          ) : selectedPart.id === 'inode-table' ? (
            <>
              <p className="fsl-subbox-title">Inodes per 4 KiB block (real ext2 vs ext4)</p>
              <dl className="fsl-kv">
                <dt>ext2 / ext3</dt>
                <dd>128 B each → 32 inodes / 4 KiB block</dd>
                <dt>ext4 default</dt>
                <dd>256 B each → 16 inodes / 4 KiB block</dd>
                <dt>i_extra_isize</dt>
                <dd>32 B used for 160 B struct (adds i_crtime, ns times)</dd>
                <dt>location rule</dt>
                <dd>group = (ino − 1) / s_inodes_per_group</dd>
              </dl>
            </>
          ) : selectedPart.id === 'boot' ? (
            <>
              <p className="fsl-subbox-title">Where byte 1,024 lands</p>
              <dl className="fsl-kv">
                <dt>1 KiB blocks</dt>
                <dd>Block 0 = padding; Group 0 starts at Block 1 (SB)</dd>
                <dt>4 KiB blocks</dt>
                <dd>Block 0 holds both the 1,024 B padding and the SB</dd>
                <dt>Other groups</dt>
                <dd>No 1,024 B boot padding</dd>
              </dl>
            </>
          ) : (
            <>
              <p className="fsl-subbox-title">What shares the data area</p>
              <dl className="fsl-kv">
                <dt>Regular files</dt>
                <dd>File contents (placed in inode&apos;s group when possible)</dd>
                <dt>Directories</dt>
                <dd>Name → inode-number records</dd>
                <dt>Pointer blocks</dt>
                <dd>Indirect blocks (ext2/3) or extent tree nodes (ext4)</dd>
              </dl>
            </>
          )}
        </div>
      </div>

      <Caption tone={sbDamaged ? 'warn' : undefined}>
        {sbDamaged
          ? `Group 0's primary superblock is corrupted. Because Group ${fallback} holds a backup superblock and full Group Descriptor Table, recovery tools (e2fsck or mount -o sb=…) can still locate every block group.`
          : hasSuperblockCopy(group, mode)
            ? `Group ${group} carries a ${
                group === 0 ? 'primary' : 'backup'
              } superblock and Group Descriptor Table, plus its own bitmaps, inode table and data blocks.`
            : `Under sparse_super, Group ${group} carries no superblock or GDT backup — it starts directly at the data block bitmap, saving space for data.`}
      </Caption>
      <Hint>
        Toy 10-group partition diagram; real-world defaults shown in the right box come from the
        ext2 layout reference and Linux kernel ext4 documentation. (With ext4&apos;s flex_bg
        enabled, bitmaps and inode tables of several groups can be packed together in the first
        group of a flex group.)
      </Hint>
    </Frame>
  )
}
