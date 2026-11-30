import { useMemo, useState } from 'react'
import { fmtMs, MECH } from '../disk/disk.logic.ts'
import { Caption, Frame } from '../kit/Frame.tsx'
import { at, oneOf } from '../kit/lookup.ts'
import {
  addInGap,
  BIG_FILE_BYTES,
  blockTradeoff,
  DISK_SLICES,
  fitsScheme,
  fmtBytes,
  growEnd,
  INITIAL_PARTITIONS,
  MAX_PARTITIONS,
  type MountOpt,
  numberOf,
  OPT_EFFECT,
  optString,
  type Partition,
  SCHEME_LABEL,
  SCHEMES,
  type Scheme,
  type Segment,
  SMALL_FILE_BYTES,
  SMALL_FILES,
  seekComparison,
  segmentAt,
  segments,
  shrinkEnd,
  USE_LABEL,
  USES,
} from './partitionPlanner.logic.ts'
import './partition-planner.css'

/**
 * A disk drawn as a bar of 40 slices (the interactive counterpart of the
 * book's Figure 6-5). The reader adds, removes and resizes partitions, gives
 * each a use and settings, damages the disk, switches between the book's
 * one-record model and GPT, and compares the average seek inside a partition
 * with the whole disk.
 */

type Sel =
  | { kind: 'part'; id: number }
  | { kind: 'record' }
  | { kind: 'backup' }
  | { kind: 'free'; slice: number }
type Msg = { text: string; tone: 'ok' | 'bad' }

const range = (s: { start: number; size: number }) =>
  s.size === 1 ? `slice ${s.start}` : `slices ${s.start}–${s.start + s.size - 1}`

function segLabel(s: Segment) {
  if (s.kind === 'record') return 'Partition table (disk record), slice 0'
  if (s.kind === 'backup') return `Backup partition table, slice ${s.start}`
  if (s.kind === 'free') return `Free space, ${range(s)}`
  return `Partition ${s.n}, ${USE_LABEL[s.part.use]}, ${range(s)}`
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const OPTS: MountOpt[] = ['ro', 'nosuid', 'noexec']

export function PartitionPlanner() {
  const [parts, setParts] = useState<Partition[]>(INITIAL_PARTITIONS)
  const [scheme, setScheme] = useState<Scheme>('book')
  const [sel, setSel] = useState<Sel>({ kind: 'part', id: 3 })
  const [msg, setMsg] = useState<Msg | null>(null)
  const [bad, setBad] = useState<number | null>(null)

  const segs = useMemo(() => segments(parts, scheme), [parts, scheme])

  // Resolve the selection against the current layout.
  const first = at(segs, 0)
  const selSeg: Segment = (() => {
    if (sel.kind === 'record') return first
    if (sel.kind === 'backup') return segs.find((s) => s.kind === 'backup') ?? first
    if (sel.kind === 'part')
      return segs.find((s) => s.kind === 'part' && s.part.id === sel.id) ?? first
    const slice = sel.slice
    return segs.find((s) => slice >= s.start && slice < s.start + s.size) ?? first
  })()
  const selPart = selSeg.kind === 'part' ? selSeg.part : null

  const select = (s: Segment) => {
    setMsg(null)
    if (s.kind === 'record') setSel({ kind: 'record' })
    else if (s.kind === 'backup') setSel({ kind: 'backup' })
    else if (s.kind === 'part') setSel({ kind: 'part', id: s.part.id })
    else setSel({ kind: 'free', slice: s.start })
  }

  const update = (patch: Partial<Partition>) => {
    if (!selPart) return
    setMsg(null)
    setParts((ps) => ps.map((p) => (p.id === selPart.id ? { ...p, ...patch } : p)))
  }

  const grow = () => {
    if (!selPart) return
    const n = numberOf(parts, selPart.id)
    const { parts: next, result } = growEnd(parts, selPart.id, scheme)
    if (result.ok) {
      setParts(next)
      setMsg({
        tone: 'ok',
        text: `Partition ${n} grew into the free slice after it. The book treats partitions as fixed in size; see the note below the planner for why this case works today.`,
      })
    } else if (result.reason === 'neighbour') {
      setMsg({
        tone: 'bad',
        text: `Blocked: partition ${result.neighbour} starts right where partition ${n} ends, and partitions may not overlap. Making room means shrinking, moving or deleting partition ${result.neighbour}, and its contents are lost unless they are copied somewhere else first. This is the book's “biggest disadvantage”.`,
      })
    } else {
      setMsg({
        tone: 'bad',
        text:
          scheme === 'gpt'
            ? `Partition ${n} already reaches the last usable slice; the final slice holds GPT's backup table.`
            : `Partition ${n} already reaches the last slice of the disk.`,
      })
    }
  }

  const shrink = () => {
    if (!selPart) return
    const next = shrinkEnd(parts, selPart.id)
    const n = numberOf(parts, selPart.id)
    if (!next) return setMsg({ tone: 'bad', text: `Partition ${n} is already one slice long.` })
    setParts(next)
    setMsg({ tone: 'ok', text: `Partition ${n} shrank by one slice, leaving free space after it.` })
  }

  const remove = () => {
    if (!selPart) return
    const n = numberOf(parts, selPart.id)
    const start = selPart.start
    setParts((ps) => ps.filter((p) => p.id !== selPart.id))
    setSel({ kind: 'free', slice: start })
    setMsg({
      tone: 'ok',
      text: `Partition ${n} removed. Its slices are free again, and everything that was stored in it is gone.`,
    })
    if (bad !== null && bad >= selPart.start && bad < selPart.start + selPart.size) setBad(null)
  }

  const add = () => {
    if (selSeg.kind !== 'free') return
    const r = addInGap(parts, selSeg.start, selSeg.size)
    if (!r)
      return setMsg({
        tone: 'bad',
        text: `This planner allows at most ${MAX_PARTITIONS} partitions.`,
      })
    setParts(r.parts)
    setSel({ kind: 'part', id: r.id })
    setMsg({ tone: 'ok', text: `New filesystem partition created at the start of the free space.` })
  }

  const chooseScheme = (s: Scheme) => {
    if (s === 'gpt' && !fitsScheme(parts, s)) {
      setMsg({
        tone: 'bad',
        text: `GPT keeps a backup table in the last slice, but a partition is using it. Shrink that partition by one slice first.`,
      })
      return
    }
    setScheme(s)
    if (bad === DISK_SLICES - 1) setBad(null)
    if (sel.kind === 'backup') setSel({ kind: 'record' })
    setMsg(
      s === 'gpt'
        ? {
            tone: 'ok',
            text: 'GPT: slice 0 now stands for the protective MBR, the GPT header and the partition entries; the last slice holds a backup copy of the header and entries.',
          }
        : {
            tone: 'ok',
            text: "Book's model: a single record in slice 0 describes every partition.",
          },
    )
  }

  const damageAt = (slice: number) => {
    setBad(slice)
    const s = segmentAt(parts, scheme, slice)
    if (s.kind === 'record') {
      setSel({ kind: 'record' })
      setMsg(
        scheme === 'gpt'
          ? {
              tone: 'ok',
              text: `Damage at slice 0: the primary partition table is unreadable. GPT keeps a backup copy of the header and entries at the end of the disk, so the table can be rebuilt from it and all ${parts.length} partitions found again.`,
            }
          : {
              tone: 'bad',
              text: `Damage at slice 0: the only partition table is unreadable. The data of all ${parts.length} partitions is still on the platters, but the system no longer knows where any of them starts or ends. One bad spot has cost every partition. Switch to GPT and try again.`,
            },
      )
      return
    }
    if (s.kind === 'backup') {
      setSel({ kind: 'backup' })
      setMsg({
        tone: 'ok',
        text: `Damage in the last slice: the backup table is unreadable, but the primary table in slice 0 still describes every partition. The backup can be rewritten from it.`,
      })
      return
    }
    if (s.kind === 'free') {
      setSel({ kind: 'free', slice })
      setMsg({
        tone: 'ok',
        text: `Damage at slice ${slice}, in free space: no partition is affected.`,
      })
      return
    }
    setSel({ kind: 'part', id: s.part.id })
    const others = parts.length - 1
    const rest = `The other ${others} partition${others === 1 ? ' is' : 's are'} untouched.`
    const what =
      s.part.use === 'swap'
        ? `No files are lost: swap only holds memory pages of running programs, which mean nothing after a reboot. But a program whose pages were swapped out onto the bad spot may crash when it needs them back, or lose what it held in memory.`
        : s.part.use === 'raw'
          ? `Only the database's data is at risk, and the database's own tools must repair it: there is no filesystem here to check.`
          : `Only this filesystem needs checking, and only its files may need restoring from a backup.`
    setMsg({
      tone: 'bad',
      text: `Damage at slice ${slice}, inside partition ${s.n} (${USE_LABEL[s.part.use].toLowerCase()}). ${what} ${rest}`,
    })
  }

  const reset = () => {
    setParts(INITIAL_PARTITIONS)
    setScheme('book')
    setSel({ kind: 'part', id: 3 })
    setBad(null)
    setMsg(null)
  }

  // Seek comparison for the selected partition.
  const seek = selPart
    ? seekComparison(selPart.start, selPart.start + selPart.size - 1)
    : seekComparison(0, DISK_SLICES - 1)
  const share = selPart ? selPart.size / DISK_SLICES : 1
  const tooThin = selPart !== null && selPart.size === 1
  const ratio = seek.inside / seek.whole

  const describe = (): string => {
    if (selSeg.kind === 'record') {
      return scheme === 'gpt'
        ? 'Slice 0 stands for the start of a GPT disk: a protective MBR (sector 0), the GPT header (sector 1) and the array of partition entries. Drawn far wider than its real size of a few dozen sectors.'
        : 'Slice 0 holds the disk (master) record: the table that says where each partition starts and how long it is. It belongs to no partition. Drawn far wider than its real size of one sector.'
    }
    if (selSeg.kind === 'backup') {
      return "The last slice holds GPT's backup copy of the header and partition entries, so a damaged primary table can be rebuilt."
    }
    if (selSeg.kind === 'free') {
      return `Free space, ${range(selSeg)}: not in any partition. Press “Add partition here” to use it.`
    }
    const p = selSeg.part
    const base = `Partition ${selSeg.n}, ${range(selSeg)} (${p.size} of ${DISK_SLICES} slices, ${pct(share)} of the disk).`
    if (p.use === 'swap')
      return `${base} Swap area: the kernel writes memory pages here to free main memory.`
    if (p.use === 'raw')
      return `${base} Raw partition: a database manages these sectors itself, with no filesystem on top.`
    return `${base} Filesystem with ${p.blockSize}-byte blocks, mount options ${optString(p)}.`
  }

  const caption = msg?.text ?? describe()
  const summary = segs.map(segLabel).join('; ')
  const trade = selPart?.use === 'fs' ? blockTradeoff(selPart.blockSize) : null
  const activeOpts = selPart ? OPTS.filter((o) => selPart.opts[o]) : []

  return (
    <Frame
      className="pp"
      label={`Disk of ${DISK_SLICES} slices, ${SCHEME_LABEL[scheme]}: ${summary}.`}
    >
      <div className="pp-top">
        <label className="xk-select">
          <span className="xk-label">Partition table</span>
          <select value={scheme} onChange={(e) => chooseScheme(oneOf(SCHEMES, e.target.value))}>
            {SCHEMES.map((s) => (
              <option key={s} value={s}>
                {SCHEME_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pp-axis" aria-hidden="true">
        <span>slice 0 · outer edge</span>
        <span>inner edge · slice {DISK_SLICES - 1}</span>
      </div>
      <div
        className="pp-bar"
        style={{ gridTemplateColumns: `repeat(${DISK_SLICES}, minmax(0, 1fr))` }}
      >
        {segs.map((s) => {
          const selected = s === selSeg
          const cls = s.kind === 'part' ? `part ${s.part.use}` : s.kind
          const short =
            s.kind === 'record'
              ? 'T'
              : s.kind === 'backup'
                ? 'B'
                : s.kind === 'part'
                  ? `${s.n}`
                  : ''
          return (
            <button
              key={`${s.kind}-${s.start}`}
              type="button"
              className={`pp-seg ${cls} ${selected ? 'selected' : ''}`}
              style={{ gridColumn: `${s.start + 1} / span ${s.size}` }}
              onClick={() => select(s)}
              aria-pressed={selected}
              aria-label={segLabel(s)}
            >
              <span className="pp-seg-text">
                {s.kind === 'part' && s.size >= 4 ? `P${s.n}` : short}
                {s.kind === 'part' && s.size >= 6 && (
                  <small> {s.part.use === 'fs' ? 'fs' : s.part.use}</small>
                )}
              </span>
            </button>
          )
        })}
        {bad !== null && (
          <span className="pp-bad" style={{ gridColumn: `${bad + 1} / span 1` }} aria-hidden="true">
            ✕
          </span>
        )}
      </div>
      <ul className="pp-legend" aria-hidden="true">
        <li>
          <i className="record" /> T = partition table{scheme === 'gpt' ? ', B = backup' : ''}
        </li>
        <li>
          <i className="fs" /> filesystem
        </li>
        <li>
          <i className="swap" /> swap
        </li>
        <li>
          <i className="raw" /> raw
        </li>
        <li>
          <i className="free" /> free
        </li>
      </ul>

      <div className="pp-body">
        <div className="pp-panel">
          <p className="pp-panel-title">{segLabel(selSeg)}</p>
          {selPart ? (
            <>
              <div className="pp-row">
                <button type="button" className="btn" onClick={shrink}>
                  ◂ Shrink
                </button>
                <button type="button" className="btn" onClick={grow}>
                  Grow ▸
                </button>
                <button type="button" className="btn btn--danger-hover" onClick={remove}>
                  Remove
                </button>
              </div>
              <label className="xk-select">
                <span className="xk-label">Use</span>
                <select
                  value={selPart.use}
                  onChange={(e) => update({ use: oneOf(USES, e.target.value) })}
                >
                  {USES.map((u) => (
                    <option key={u} value={u}>
                      {USE_LABEL[u]}
                    </option>
                  ))}
                </select>
              </label>
              {selPart.use === 'fs' && trade && (
                <>
                  <label className="xk-select">
                    <span className="xk-label">Filesystem block size</span>
                    <select
                      value={selPart.blockSize}
                      onChange={(e) =>
                        update({ blockSize: e.target.value === '1024' ? 1024 : 4096 })
                      }
                    >
                      <option value={1024}>1024 bytes</option>
                      <option value={4096}>4096 bytes</option>
                    </select>
                  </label>
                  <dl className="pp-trade">
                    <dt>
                      {SMALL_FILES.toLocaleString('en-US')} files of {SMALL_FILE_BYTES} bytes
                    </dt>
                    <dd>
                      occupy {fmtBytes(trade.smallUsed)}, of which{' '}
                      <b>{fmtBytes(trade.smallWasted)} wasted</b>
                    </dd>
                    <dt>One {fmtBytes(BIG_FILE_BYTES)} file</dt>
                    <dd>
                      is <b>{trade.bigBlocks.toLocaleString('en-US')} blocks</b> for the filesystem
                      to track
                    </dd>
                  </dl>
                  <fieldset className="pp-opts">
                    <legend>Mount options</legend>
                    {OPTS.map((o) => (
                      <label key={o} className="xk-check">
                        <input
                          type="checkbox"
                          checked={selPart.opts[o]}
                          onChange={(e) =>
                            update({ opts: { ...selPart.opts, [o]: e.target.checked } })
                          }
                        />
                        <code>{o}</code>
                      </label>
                    ))}
                  </fieldset>
                  <p className="pp-note">
                    findmnt would show <code>{optString(selPart)}</code>
                    {activeOpts.length > 0
                      ? `: ${activeOpts.map((o) => OPT_EFFECT[o]).join('; ')}.`
                      : ': files can be read, written and run normally.'}
                  </p>
                </>
              )}
            </>
          ) : selSeg.kind === 'free' ? (
            <div className="pp-row">
              <button type="button" className="btn btn--primary" onClick={add}>
                Add partition here
              </button>
            </div>
          ) : (
            <p className="pp-note">Fixed. It belongs to no partition and cannot be removed.</p>
          )}
          <div className="pp-row">
            <button
              type="button"
              className="btn"
              onClick={() => damageAt(Math.floor(Math.random() * DISK_SLICES))}
            >
              Bad spot (random slice)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => damageAt(selSeg.start + Math.floor(selSeg.size / 2))}
            >
              Damage selected
            </button>
            <button type="button" className="btn" onClick={() => damageAt(0)}>
              Damage slice 0
            </button>
            <button type="button" className="btn" onClick={reset}>
              Reset
            </button>
          </div>
        </div>

        <div className="pp-panel">
          <p className="pp-panel-title">Average seek for random requests</p>
          <div className="pp-bars">
            <Bar
              label={
                selPart
                  ? `Inside partition ${numberOf(parts, selPart.id)} (${pct(share)} of the disk)`
                  : 'Select a partition'
              }
              value={selPart ? (tooThin ? 'too thin to model' : fmtMs(seek.inside)) : '—'}
              ms={selPart && !tooThin ? seek.inside : 0}
              max={seek.whole}
              cls="inside"
            />
            <Bar
              label="Spread over the whole disk"
              value={fmtMs(seek.whole)}
              ms={seek.whole}
              max={seek.whole}
              cls="whole"
            />
          </div>
          <p className="pp-note pp-result">
            {!selPart
              ? 'Select a partition to compare.'
              : tooThin
                ? 'A one-slice partition is a single cylinder band in this toy model, so it would show no seek at all. A real partition that small would still need short seeks; grow it to two or more slices to compare.'
                : `Requests confined here need ${pct(ratio)} of the whole-disk seek: a cut of ${pct(1 - ratio)} for a partition that is ${pct(share)} of the disk.`}
          </p>
          <p className="pp-note">
            Seek only, rotation not included. Toy model: each slice is a band of cylinders, and seek
            times come from the same model as the Disk Geometry explorer ({MECH.fullStrokeMs} ms
            full stroke, {MECH.settleMs} ms settle). It assumes every request stays inside the
            partition.
          </p>
        </div>
      </div>

      <Caption tone={msg?.tone === 'ok' ? 'ok' : msg?.tone === 'bad' ? 'danger' : undefined}>
        {caption}
      </Caption>
    </Frame>
  )
}

function Bar(props: { label: string; value: string; ms: number; max: number; cls: string }) {
  const w = props.max > 0 ? (props.ms / props.max) * 100 : 0
  return (
    <div className="pp-bar-row">
      <div className="pp-bar-label">
        <span>{props.label}</span>
        <b>{props.value}</b>
      </div>
      <div className="pp-bar-track">
        <div className={`pp-bar-fill ${props.cls}`} style={{ width: `${w}%` }} />
      </div>
    </div>
  )
}
