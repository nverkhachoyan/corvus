import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at, must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { StepButtons } from '../kit/StepButtons.tsx'
import {
  BOOK_FSID,
  humanBytes,
  type LineSource,
  MOUNTS,
  type Mount,
  outLines,
  STEPS,
  type StepId,
  usageOf,
} from './statfs.logic.ts'
import './statfs-hybrid.css'

/**
 * Which stat -f line comes from statvfs, which from statfs, and what df
 * computes from the block counts. Default mount is /, where free and
 * available differ.
 */

function focusOf(step: StepId): LineSource | 'df' | 'magic' {
  switch (step) {
    case 'lines':
      return 'statvfs'
    case 'vfs':
      return 'statvfs'
    case 'fs':
      return 'statfs'
    case 'magic':
      return 'magic'
    case 'df':
      return 'df'
  }
}

function lineOn(source: LineSource, step: StepId): boolean {
  if (step === 'lines') return source === 'statvfs' || source === 'statfs'
  if (step === 'vfs') return source === 'statvfs'
  if (step === 'fs' || step === 'magic') return source === 'statfs'
  if (step === 'df') return source === 'statvfs'
  return false
}

function rowClass(source: LineSource, step: StepId): string {
  const on = lineOn(source, step)
  if (source === 'statfs') return on ? 'on from-fs' : 'from-fs'
  return on ? 'on' : ''
}

export function StatfsHybrid() {
  const [mountId, setMountId] = useState<Mount['id']>('root')
  const [step, setStep] = useState(0)
  const mount = must(
    MOUNTS.find((m) => m.id === mountId),
    'mount',
  )
  const usage = usageOf(mount)
  const lines = outLines(mount)
  const current = at(STEPS, step)
  const focus = focusOf(current.id)

  const pctText =
    usage.pct1 === null
      ? 'no percentage, because used + available is 0'
      : `${usage.pct1}% of (used + available)`
  const dfText = mount.dfUse === null ? 'df printed a dash' : `df printed ${mount.dfUse}`

  const caption =
    `${mount.path}, step ${step + 1} of ${STEPS.length} (${current.title}). ` +
    `Type ${mount.typeName} from f_type ${mount.magicText}. ` +
    `Free ${mount.bfree.toLocaleString('en-US')}, available ${mount.bavail.toLocaleString('en-US')}.` +
    (current.id === 'df' ? ` ${pctText}; ${dfText}.` : '')

  return (
    <Frame className="statfs" label={caption}>
      <div className="statfs-controls">
        <Segmented
          label="Path inside the filesystem"
          stack
          options={MOUNTS.map((m) => ({
            value: m.id,
            label: m.path,
            detail: `${m.typeName} · ${m.magicText}`,
          }))}
          value={mountId}
          onChange={setMountId}
        />
        <Segmented
          label="Step"
          options={STEPS.map((s, i) => ({ value: i, label: `${i + 1}. ${s.title}` }))}
          value={step}
          onChange={setStep}
        />
      </div>

      <div className="statfs-stage">
        <StepButtons step={step} count={STEPS.length} onStep={setStep} />
        <p className="statfs-title">
          {current.title}
          {focus === 'magic'
            ? `: ${mount.magicMacro} is ${mount.magicText}, reported as ${mount.typeName}`
            : ''}
        </p>
        <ul className="statfs-lines">
          {lines.map((line) => (
            <li key={line.label} className={rowClass(line.source, current.id)}>
              <span className="name">{line.label}</span>
              <span className="val">{line.value}</span>
              <span className="src">
                {line.source === 'statfs'
                  ? 'statfs f_type'
                  : line.source === 'argv'
                    ? 'the path'
                    : 'statvfs'}
              </span>
            </li>
          ))}
        </ul>

        {current.id === 'df' && (
          <div className="statfs-math">
            <p>
              Used blocks = total − free = {usage.usedBlocks.toLocaleString('en-US')}. Reserved =
              free − available = {usage.reservedBlocks.toLocaleString('en-US')} (
              {humanBytes(usage.reservedBytes)}).
            </p>
            <p>
              Available bytes = {mount.bavail.toLocaleString('en-US')} × f_frsize{' '}
              {mount.frsize.toLocaleString('en-US')} = {usage.availBytes.toLocaleString('en-US')} (
              {humanBytes(usage.availBytes)}). f_bsize is also {mount.bsize.toLocaleString('en-US')}{' '}
              here, so a product with the block size is the same number.
            </p>
            <p>
              {usage.pct1 === null
                ? 'used + available is 0, so there is no use percentage. df prints a dash.'
                : `Use share = ${usage.usedBlocks.toLocaleString('en-US')} / ${usage.denomBlocks.toLocaleString('en-US')} = ${usage.pct1}%. On this run df printed ${mount.dfUse}.`}
            </p>
            {mount.dfHSize && (
              <p>
                Filesystem size is {humanBytes(usage.totalBytes)}. <code>df -h</code> printed{' '}
                {mount.dfHSize} for that size.
              </p>
            )}
          </div>
        )}

        {current.id === 'vfs' && (
          <div className="statfs-fsid">
            <p>
              The book's <code>fsidtest</code> printed <code>{BOOK_FSID.raw}</code> from{' '}
              <code>statvfs</code>'s unsigned long. On little-endian Linux the low 32 bits of that
              long are <code>val[0]</code>, so <code>%lx</code> prints <code>val[1]</code> first.
              The low half is <code>{BOOK_FSID.low}</code> and the high half is{' '}
              <code>{BOOK_FSID.high}</code>. Printing low then high gives{' '}
              <code>{BOOK_FSID.printed}</code>, which is what <code>stat -f</code> showed.
            </p>
            <p>The figure uses that published pair, not a local filesystem id.</p>
          </div>
        )}
      </div>

      <div className="statfs-caption">
        <Caption>{caption}</Caption>
      </div>
      <div className="statfs-note">
        <Hint>
          Snapshot from one paired run on 2026-11-24. Free and available counts change as files are
          written. The filesystem id is omitted. Block counts are in <code>f_frsize</code> units.
          Here <code>f_frsize</code> and <code>f_bsize</code> are both 4096. The type name is the
          only value taken from statfs, and its row uses a different highlight from the statvfs
          rows.
        </Hint>
      </div>
    </Frame>
  )
}
