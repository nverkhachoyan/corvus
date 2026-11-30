import { useId, useMemo, useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import {
  BLOCK_BYTES,
  type Cost,
  contiguous,
  DRIVES,
  type Drive,
  fmtRate,
  fmtTime,
  RPM_CHOICES,
  rateAt,
  scattered,
} from './seqVsRandom.logic.ts'
import './seq-vs-random.css'

/**
 * Scattered vs contiguous: the cost of reading N 4 KiB blocks from a real
 * drive (OSTEP's example values), split into seek, rotational delay and
 * transfer. Answers the section's driving question.
 */

const PARTS = [
  { key: 'seek', label: 'Seek', color: 'var(--hl-cylinder)' },
  { key: 'rotation', label: 'Rotational delay', color: 'var(--hl-track)' },
  { key: 'transfer', label: 'Transfer', color: 'var(--hl-sector)' },
] as const

const QUICK = [1, 16, 256, 1000]

export function SeqVsRandom() {
  const [driveId, setDriveId] = useState<Drive['id']>('barracuda')
  const drive = must(
    DRIVES.find((d) => d.id === driveId),
    'drive',
  )
  const [rpm, setRpm] = useState<number>(drive.rpm)
  const [n, setN] = useState(1)
  const id = useId()

  const pickDrive = (d: Drive) => {
    setDriveId(d.id)
    setRpm(d.rpm)
  }

  const sc = useMemo(() => scattered(n, drive, rpm), [n, drive, rpm])
  const ct = useMemo(() => contiguous(n, drive, rpm), [n, drive, rpm])
  const max = Math.max(sc.total, ct.total)
  const ratio = sc.total / ct.total
  const bytes = n * BLOCK_BYTES
  const whatIf = rpm !== drive.rpm

  const biggest = (c: Cost) => {
    const top = PARTS.reduce((a, p) => (c[p.key] > c[a.key] ? p : a), PARTS[0])
    return `${top.label.toLowerCase()} ${pct(c[top.key] / c.total)}`
  }

  const caption =
    `${n} block${n === 1 ? '' : 's'} of 4 KiB on the ${drive.name} at ${rpm.toLocaleString('en-US')} RPM. ` +
    `Scattered: ${fmtTime(sc.total)}, ${fmtRate(sc.mbps)}, largest part ${biggest(sc)}. ` +
    `Contiguous: ${fmtTime(ct.total)}, ${fmtRate(ct.mbps)}, largest part ${biggest(ct)}. ` +
    (n === 1
      ? 'With one block the two patterns are the same request.'
      : `Contiguous is ${fmtRatio(ratio)} faster.`)

  return (
    <Frame className="svr" labelledBy={`${id}-cap`}>
      <div className="svr-controls">
        <Segmented
          label="Drive"
          stack
          options={DRIVES.map((d) => ({
            value: d.id,
            label: d.name,
            detail: `${d.rpm.toLocaleString('en-US')} RPM · ${d.avgSeekMs} ms seek · ${d.maxMBps} MB/s`,
          }))}
          value={driveId}
          onChange={(next) =>
            pickDrive(
              must(
                DRIVES.find((d) => d.id === next),
                'drive',
              ),
            )
          }
        />
        <Segmented
          label={
            <>
              Spindle speed <em>(what if: same arm, same tracks)</em>
            </>
          }
          options={RPM_CHOICES.map((r) => ({
            value: r,
            label: r.toLocaleString('en-US'),
            detail: r === drive.rpm ? 'as built' : undefined,
          }))}
          value={rpm}
          onChange={setRpm}
          className="svr-rpm"
        />

        <div className="svr-field">
          <label className="svr-label" htmlFor={`${id}-n`}>
            Blocks to read: <b>{n}</b> × 4 KiB = {fmtBytes(bytes)}
          </label>
          <input
            id={`${id}-n`}
            type="range"
            min={1}
            max={1000}
            value={n}
            onChange={(e) => setN(Number(e.target.value))}
          />
          <Segmented
            label="Quick picks"
            hideLabel
            options={QUICK.map((q) => ({ value: q, label: String(q) }))}
            value={n}
            onChange={setN}
            className="svr-quick"
          />
        </div>
      </div>

      <div className="svr-results">
        <Row title="Scattered" sub={`${n} separate random reads`} c={sc} max={max} />
        <Row
          title="Contiguous"
          sub="one seek, one rotational delay, then a single run"
          c={ct}
          max={max}
        />
        <p className="svr-ratio">
          {n === 1 ? (
            <>One block: both patterns are the same single request.</>
          ) : (
            <>
              Contiguous is <strong>{fmtRatio(ratio)}</strong> faster
            </>
          )}
        </p>
      </div>

      <div className="svr-caption">
        <Caption id={`${id}-cap`}>{caption}</Caption>
      </div>
      <div className="svr-note">
        <Hint>
          Real-drive values: the two drives are OSTEP’s examples (Fig. 37.5); 1 MB = 10<sup>6</sup>{' '}
          bytes. Every scattered read pays the drive’s average seek and half a revolution.{' '}
          {whatIf && (
            <>
              At {rpm.toLocaleString('en-US')} RPM the transfer rate scales to{' '}
              {rateAt(drive, rpm).toFixed(0)} MB/s, because each track holds the same bytes but
              passes the head more (or less) often.{' '}
            </>
          )}
          The contiguous run ignores the brief head and track switches it crosses every ~0.9 MB.
        </Hint>
      </div>
    </Frame>
  )
}

function Row({ title, sub, c, max }: { title: string; sub: string; c: Cost; max: number }) {
  return (
    <section className="svr-row">
      <h4>
        {title} <span>{sub}</span>
      </h4>
      <p className="svr-total">
        <strong>{fmtTime(c.total)}</strong> · {fmtRate(c.mbps)}
      </p>
      <div className="svr-track" aria-hidden="true">
        <div className="svr-bar" style={{ width: `${Math.max(0.4, (c.total / max) * 100)}%` }}>
          {PARTS.map((p) => (
            <span key={p.key} style={{ flexGrow: c[p.key], background: p.color }} />
          ))}
        </div>
      </div>
      <ul className="svr-parts">
        {PARTS.map((p) => (
          <li key={p.key}>
            <i style={{ background: p.color }} aria-hidden="true" />
            {p.label} <b>{fmtTime(c[p.key])}</b> <span>{pct(c[p.key] / c.total)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function fmtRatio(r: number) {
  return r >= 10 ? `${Math.round(r)}×` : `${r.toFixed(1)}×`
}

function pct(f: number) {
  const v = f * 100
  return v > 0 && v < 1 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`
}

function fmtBytes(b: number) {
  if (b === 1024 * 1024) return '1 MiB'
  if (b < 1e6) return `${(b / 1024).toFixed(0)} KiB`
  return `${(b / 1e6).toFixed(1)} MB`
}
