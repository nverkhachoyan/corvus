import { type ReactNode, useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import { StepButtons } from '../kit/StepButtons.tsx'
import {
  PAGE_BYTES,
  STEP_COUNT,
  STEP_TITLES,
  summary,
  TARGETS,
  type TargetId,
  targetById,
} from './vfsDispatch.logic.ts'
import './vfs-dispatch.css'

/**
 * The same open()/read() walked onto ext4, vfat, proc and tmpfs.
 * Switching the file changes the function pointer and where the bytes
 * come from. The system-call name does not change.
 */

function Card(props: { title: string; active: boolean; waiting: boolean; children: ReactNode }) {
  return (
    <li className={props.active ? 'vfs-card active' : props.waiting ? 'vfs-card wait' : 'vfs-card'}>
      <h3>{props.title}</h3>
      {props.waiting ? <p>Not reached yet.</p> : props.children}
    </li>
  )
}

export function VfsDispatch() {
  const [id, setId] = useState<TargetId>('ext4')
  const [step, setStep] = useState(0)
  const t = targetById(id)

  const choose = (next: TargetId) => {
    setId(next)
    setStep(0)
  }

  return (
    <Frame className="vfs" label={summary(id, step)}>
      <div className="vfs-controls">
        <Segmented
          label="File"
          options={TARGETS.map((item) => ({ value: item.id, label: item.fstype }))}
          value={id}
          onChange={choose}
        />
        <StepButtons step={step} count={STEP_COUNT} onStep={setStep} />
      </div>

      <ol className="vfs-flow">
        <Card title="System call" active={step === 0 || step >= 5} waiting={false}>
          <p>
            <code>open({t.path}, …)</code> does the lookup, the dentry and the{' '}
            <code>struct file</code>.
          </p>
          <p>
            <code>read(fd, …)</code> comes after. It is given the descriptor, not the path, and it
            calls <code>vfs_read</code>, then <code>f_op→read_iter</code>.
          </p>
        </Card>
        <Card title="Dentry" active={step === 1} waiting={step < 1}>
          <p>
            Name <code>{t.path.split('/').pop()}</code> in the directory-entry cache. A miss calls
            this filesystem's <code>lookup</code>.
          </p>
        </Card>
        <Card title="Superblock" active={step === 2} waiting={step < 2}>
          {t.examplePath ? (
            <p>
              The path is the book's example. It is not a file on this machine's{' '}
              <code>{t.mount}</code> mount. The superblock is the in-memory object for whichever
              mount the path actually lands on. This machine's <code>{t.fstype}</code> mount,
              measured separately, is <code>{t.mount}</code>
              {t.needsDevice ? ', on a block device' : ''}. Block size {t.blockBytes} bytes.{' '}
              <code>stat -f</code> prints the type as <code>{t.statType}</code>.
            </p>
          ) : (
            <p>
              Mounted at <code>{t.mount}</code> as <code>{t.fstype}</code>
              {t.needsDevice ? ', on a block device' : ', no block device (nodev)'}. The superblock
              is the in-memory mount object. Block size {t.blockBytes} bytes
              {t.blocks === 0 ? ', 0 blocks' : ''}. <code>stat -f</code> prints the type as{' '}
              <code>{t.statType}</code>.
            </p>
          )}
        </Card>
        <Card title="Inode" active={step === 3} waiting={step < 3}>
          <p>
            {t.needsDevice
              ? 'Backed by on-disk metadata.'
              : 'Synthesized in memory. No disk inode table.'}
          </p>
        </Card>
        <Card title="struct file" active={step === 4 || step === 5} waiting={step < 4}>
          <div className="vfs-slots">
            <div className="vfs-slot empty">
              <code>f_op→read</code>
              <span>empty</span>
            </div>
            <div className={step >= 5 ? 'vfs-slot set' : 'vfs-slot'}>
              <code>f_op→read_iter</code>
              <span>{t.readFn}</span>
            </div>
          </div>
        </Card>
        <Card title="Where the bytes come from" active={step === 6} waiting={step < 6}>
          <p>Next hop: {t.readNext}.</p>
          <p>Bytes: {t.bytesFrom}.</p>
        </Card>
      </ol>

      <Caption>
        <strong>
          {step + 1}/{STEP_COUNT} {STEP_TITLES[step]}. {t.fstype}.{' '}
        </strong>
        {t.steps[step]}
      </Caption>
      <Hint>
        Block size {PAGE_BYTES} and proc's 0 blocks were measured on the machine this section was
        written on. The ext4 and vfat paths are the book's examples. They are not files on the
        measured mounts, <code>/boot</code> and <code>/boot/efi</code>. Kernel symbol names are from
        the current source, not from the book.
      </Hint>
    </Frame>
  )
}
