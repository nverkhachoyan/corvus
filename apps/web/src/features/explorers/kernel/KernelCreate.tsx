import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import { StepButtons } from '../kit/StepButtons.tsx'
import {
  BLOCK_COUNT,
  type CommitMode,
  DATA_BLOCKS,
  DIRECT_SLOTS,
  diskAt,
  FILE_BYTES,
  INODE_COUNT,
  LAST_BLOCK_USED,
  memoryDelta,
  NEW_INODE,
  type Snap,
  type SnapDelta,
  STEP_COUNT,
  snapDelta,
  summary,
  TOY_BLOCK_BYTES,
  viewAt,
} from './kernelCreate.logic.ts'
import './kernel-create.css'

/**
 * Steppable create-and-write on a toy ext-style filesystem. Two columns:
 * kernel memory and the disk. Buffered mode (the book's account) moves the
 * disk column only at the flush. Eager mode writes each step's metadata
 * immediately, so "Cut power" can show a torn filesystem.
 */

function BitRow(props: {
  count: number
  start: number
  used: boolean[]
  hot: boolean[]
  stale?: boolean[]
  filled?: boolean[]
}) {
  return (
    <ol className="kfs-bits">
      {Array.from({ length: props.count }, (_, i) => {
        const n = props.start + i
        const cls = [
          'kfs-bit',
          props.used[i] ? 'used' : '',
          props.hot[i] ? 'hot' : '',
          props.stale?.[i] ? 'stale' : '',
          props.filled?.[i] ? 'filled' : '',
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <li key={n} className={cls}>
            {n}
          </li>
        )
      })}
    </ol>
  )
}

function Column(props: { title: string; snap: Snap | null; hot: SnapDelta; showBuffer: boolean }) {
  if (!props.snap) {
    return (
      <div className="kfs-col gone">
        <h3>{props.title}</h3>
        <p className="kfs-empty">Gone with the power. Only the disk column survives.</p>
      </div>
    )
  }
  const s = props.snap
  const holdsNewFile = (i: number) => s.newInode?.pointers.includes(i) === true
  const stale = s.blockUsed.map(
    (used, i) => used && DATA_BLOCKS.some((b) => b === i) && !s.dataWritten && holdsNewFile(i),
  )
  const filled = s.blockUsed.map((used, i) => used && s.dataWritten && holdsNewFile(i))
  return (
    <div className="kfs-col">
      <h3>{props.title}</h3>
      <h4>Inode bitmap (1–{INODE_COUNT})</h4>
      <BitRow count={INODE_COUNT} start={1} used={s.inodeUsed} hot={props.hot.inodes} />
      <h4>Inode {NEW_INODE}</h4>
      {s.newInode ? (
        <p
          className={
            props.hot.inodes[NEW_INODE - 1] ||
            props.hot.modeHot ||
            props.hot.sizeHot ||
            props.hot.linksHot ||
            props.hot.pointersHot ||
            s.newInode.pointers.some((p) => p !== null && props.hot.blocks[p])
              ? 'kfs-inode hot'
              : 'kfs-inode'
          }
        >
          <span className={props.hot.modeHot ? 'kfs-field hot' : 'kfs-field'}>
            mode {s.newInode.mode}
          </span>
          <br />
          <span className={props.hot.sizeHot ? 'kfs-field hot' : 'kfs-field'}>
            size {s.newInode.size} B
          </span>
          {' · '}
          <span className={props.hot.linksHot ? 'kfs-field hot' : 'kfs-field'}>
            links {s.newInode.links}
          </span>
          <br />
          <span className={props.hot.pointersHot ? 'kfs-field hot' : 'kfs-field'}>
            direct[{DIRECT_SLOTS}]:{' '}
            {s.newInode.pointers.map((p) => (p === null ? '—' : String(p))).join('  ')}
          </span>
        </p>
      ) : (
        <p className="kfs-empty">Free. The bitmap bit is clear.</p>
      )}
      <h4>Directory entries</h4>
      <ul className="kfs-names">
        {s.dirents.map((d) => (
          <li key={d.name} className={props.hot.direntNames.includes(d.name) ? 'hot' : ''}>
            ({d.ino}, {d.name})
          </li>
        ))}
      </ul>
      <h4>Data-block bitmap (0–{BLOCK_COUNT - 1})</h4>
      <BitRow
        count={BLOCK_COUNT}
        start={0}
        used={s.blockUsed}
        hot={props.hot.blocks}
        stale={stale}
        filled={filled}
      />
      {props.showBuffer && (
        <>
          <h4>Kernel buffer</h4>
          <p className={props.hot.bufferHot ? 'kfs-buf hot' : 'kfs-buf'}>
            {s.bufferBytes === 0
              ? 'Empty.'
              : s.dataWritten
                ? `${s.bufferBytes} bytes, copied out to blocks ${DATA_BLOCKS.join(', ')}.`
                : `${s.bufferBytes} bytes waiting. Not on the disk.`}
          </p>
        </>
      )}
      {!props.showBuffer && s.dataWritten && (
        <>
          <h4>Bytes in the new blocks</h4>
          <p className="kfs-buf">
            {FILE_BYTES} bytes in blocks {DATA_BLOCKS.join(', ')}. The last block holds{' '}
            {LAST_BLOCK_USED} of its {TOY_BLOCK_BYTES} bytes.
          </p>
        </>
      )}
      {!props.showBuffer && !s.dataWritten && s.newInode?.pointers.some((p) => p !== null) && (
        <>
          <h4>Bytes in the new blocks</h4>
          <p className="kfs-buf">
            Reserved, but still holding old bytes. The new data has not been written.
          </p>
        </>
      )}
    </div>
  )
}

export function KernelCreate() {
  const [step, setStep] = useState(0)
  const [mode, setMode] = useState<CommitMode>('buffered')
  const [cut, setCut] = useState(false)

  const view = viewAt(step, mode)
  const delta = memoryDelta(step)
  const diskHot = snapDelta(diskAt(Math.max(0, step - 1), mode), view.disk)
  const caption = cut ? view.crash : view.action

  const jump = (next: number) => {
    setStep(Math.max(0, Math.min(STEP_COUNT - 1, next)))
  }

  return (
    <Frame className="kfs" label={summary(step, mode, cut)}>
      <div className="kfs-controls">
        <label className="xk-select">
          <span className="xk-label">Step</span>
          <select
            value={step}
            onChange={(e) => jump(Number(e.target.value))}
            aria-label="Walkthrough step"
          >
            {Array.from({ length: STEP_COUNT }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the steps are a fixed sequence
              <option key={i} value={i}>
                {i + 1}. {viewAt(i, mode).title}
              </option>
            ))}
          </select>
        </label>
        <StepButtons step={step} count={STEP_COUNT} onStep={jump} />
        <Segmented
          label="When updates hit the disk"
          options={[
            { value: 'buffered', label: 'Flush only at the end' },
            { value: 'eager', label: 'Write each step to disk' },
          ]}
          value={mode}
          onChange={setMode}
        />
        <Segmented
          label="Power"
          options={[
            { value: false, label: 'Power on' },
            { value: true, label: 'Cut power' },
          ]}
          value={cut}
          onChange={setCut}
        />
      </div>

      <div className="kfs-cols">
        <Column title="Kernel memory" snap={cut ? null : view.memory} hot={delta} showBuffer />
        <Column title="On disk" snap={view.disk} hot={diskHot} showBuffer={false} />
      </div>
      <p className="kfs-legend">
        Shaded number: in use. A ring on a number or a directory name means that bit or name changed
        on this step. A ring on an inode field (mode, size, links, pointers) or on the kernel buffer
        means that field changed on this step. Amber block: reserved, old bytes. Green block: holds
        the new file. Inode 1 is this directory, 2 is notes.txt (block 1), 4 is draft.c (block 5), 8
        is the parent. Toy blocks are {TOY_BLOCK_BYTES} bytes.
      </p>
      <Caption tone={cut ? 'warn' : undefined}>
        <strong>{cut ? '' : `${step + 1}/${STEP_COUNT} ${view.title}. `}</strong>
        {caption}
      </Caption>
      <Hint>
        Toy values: {INODE_COUNT} inodes, {BLOCK_COUNT} data blocks of {TOY_BLOCK_BYTES} bytes,{' '}
        {DIRECT_SLOTS} direct slots. Not a real ext4 disk. The book’s worked example claims inode
        47; this table’s first free inode is {NEW_INODE}.
      </Hint>
    </Frame>
  )
}
