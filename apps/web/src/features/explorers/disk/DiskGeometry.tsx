import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { oneOf } from '../kit/lookup.ts'
import { RangeField } from '../kit/RangeField.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import type { ExplorerProps } from '../kit/types.ts'
import type {
  DiskScene,
  HighlightMode,
  HoverInfo,
  LiveStatus,
  OpResult,
  ViewPreset,
} from './DiskScene.ts'
import {
  averageAccess,
  blockOf,
  capacityBytes,
  type DiskConfig,
  fmtMs,
  formatBytes,
  periodMs,
  REAL_SECTORS_PER_TRACK,
  realTrackTransferMs,
  type Selection,
  sectorsOnTrack,
  surfaces,
  zoneOf,
} from './disk.logic.ts'
import './disk-geometry.css'

const MODES: { id: HighlightMode; label: string }[] = [
  { id: 'surface', label: 'Surface' },
  { id: 'track', label: 'Track' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'sector', label: 'Sector' },
  { id: 'block', label: 'Block' },
  { id: 'none', label: 'None' },
]

const EXPLAIN: Record<HighlightMode, string> = {
  surface:
    'Each platter has two recording surfaces, top and bottom, and each surface has its own head. Surfaces are numbered from the top: surface 0 is the top of platter 0.',
  track:
    'A track is one concentric ring on one surface. Track 0 is the outermost. With the head held still, the track streams past it once per revolution.',
  cylinder:
    'A cylinder is the same track number on every surface. All heads move together, so every track in a cylinder can be read without seeking.',
  sector:
    'A track is cut into sectors that each hold the same number of bytes (512 here). Watch the numbers: they pass under the head in order as the platter spins.',
  block:
    'A physical block is one or more adjacent sectors, and is the smallest unit transferred to or from the disk. Change “sectors per block” to regroup them.',
  none: 'Drag to orbit, scroll to zoom. Hover a platter to identify a surface, track and sector; click to select it.',
}

const DEFAULT_CFG: DiskConfig = {
  platters: 3,
  tracks: 12,
  sectors: 8,
  zoned: false,
  sectorsPerBlock: 2,
  rpm: 7200,
}

const INITIAL_STATUS: LiveStatus = {
  motor: 'off',
  rpmNow: 0,
  phase: 'idle',
  parked: true,
  headTrack: null,
  sectorUnderHead: null,
  ready: false,
}

/**
 * focus="geometry": parts and layout only (highlights, selection, geometry).
 * focus="timing":   hardware controls and the timing readouts.
 * focus="all":      everything (default).
 */
const FOCUSES = ['all', 'geometry', 'timing'] as const
type Focus = (typeof FOCUSES)[number]
const HIGHLIGHTS: readonly HighlightMode[] = [
  'none',
  'surface',
  'track',
  'cylinder',
  'sector',
  'block',
]

/** The catalog's `disk-geometry`: `focus` and `highlight` from the guide's block. */
export function DiskGeometryExplorer({ params }: ExplorerProps) {
  return (
    <DiskGeometry
      focus={oneOf(FOCUSES, params.focus ?? 'all')}
      initialMode={oneOf(HIGHLIGHTS, params.highlight ?? 'track')}
    />
  )
}

export function DiskGeometry({
  focus = 'all',
  initialMode = 'track',
}: {
  focus?: Focus
  initialMode?: HighlightMode
}) {
  const showGeometry = focus !== 'timing'
  const showTiming = focus !== 'geometry'
  const mountRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<DiskScene | null>(null)
  const [scene, setScene] = useState<DiskScene | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const [cfg, setCfg] = useState<DiskConfig>(DEFAULT_CFG)
  const [sel, setSel] = useState<Selection>({ surface: 0, track: 3, sector: 2 })
  const [mode, setMode] = useState<HighlightMode>(initialMode)
  const [exploded, setExploded] = useState(false)
  const [labels, setLabels] = useState(true)
  const [slowmo, setSlowmo] = useState(250)
  const [motor, setMotor] = useState(true)
  const [status, setStatus] = useState<LiveStatus>(INITIAL_STATUS)
  const [hover, setHover] = useState<HoverInfo | null>(null)
  const [history, setHistory] = useState<OpResult[]>([])

  // Mount the three.js scene once; it is loaded lazily so the page text
  // renders before the 3D library arrives.
  useEffect(() => {
    let disposed = false
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) setMotor(false)
    import('./DiskScene')
      .then(({ DiskScene }) => {
        if (disposed || !mountRef.current) return
        const created = new DiskScene(
          mountRef.current,
          DEFAULT_CFG,
          {
            onStatus: setStatus,
            onHover: setHover,
            onPick: (s) => setSel(s),
            onOpDone: (r) => setHistory((h) => [r, ...h].slice(0, 6)),
          },
          !reduce,
        )
        sceneRef.current = created
        setScene(created)
      })
      .catch((e: unknown) => setFailed(String(e)))
    return () => {
      disposed = true
      sceneRef.current?.dispose()
      sceneRef.current = null
    }
  }, [])

  // Clamp the selection when the geometry shrinks.
  const clamped = useMemo<Selection>(() => {
    const surface = Math.min(sel.surface, surfaces(cfg) - 1)
    const track = Math.min(sel.track, cfg.tracks - 1)
    const sector = Math.min(sel.sector, sectorsOnTrack(track, cfg) - 1)
    return { surface, track, sector }
  }, [sel, cfg])

  // Every setter re-runs once the lazily created scene exists.
  useEffect(() => scene?.setConfig(cfg), [scene, cfg])
  useEffect(() => scene?.setSelection(clamped), [scene, clamped])
  useEffect(() => scene?.setMode(mode), [scene, mode])
  useEffect(() => scene?.setExploded(exploded), [scene, exploded])
  useEffect(() => scene?.setLabels(labels), [scene, labels])
  useEffect(() => scene?.setSlowmo(slowmo), [scene, slowmo])
  useEffect(() => scene?.setMotor(motor), [scene, motor])

  const update = (patch: Partial<DiskConfig>) => setCfg((c) => ({ ...c, ...patch }))
  const ns = sectorsOnTrack(clamped.track, cfg)
  const block = blockOf(clamped, cfg)
  const avg = useMemo(() => averageAccess(cfg), [cfg])
  const busy = status.phase !== 'idle'

  const randomRead = () => {
    const track = Math.floor(Math.random() * cfg.tracks)
    const s: Selection = {
      surface: Math.floor(Math.random() * surfaces(cfg)),
      track,
      sector: Math.floor(Math.random() * sectorsOnTrack(track, cfg)),
    }
    setSel(s)
    if (mode === 'none' || mode === 'surface' || mode === 'cylinder') setMode('block')
    sceneRef.current?.read(s)
  }

  const read = () => {
    if (mode === 'none' || mode === 'surface' || mode === 'cylinder') setMode('block')
    sceneRef.current?.read(clamped)
  }

  const last = history[0]
  const modeLabel = MODES.find((m) => m.id === mode)?.label ?? ''

  // Why the hardware buttons are disabled, if they are.
  const notReady = status.ready
    ? null
    : status.motor === 'off' || status.motor === 'spinning-down'
      ? 'Press Spin up first: this drive must be spinning at full speed before it can seek or read.'
      : status.motor === 'spinning-up' || status.parked || status.phase === 'load'
        ? 'Wait a moment: the platters are spinning up and the heads are moving out of their park position.'
        : busy
          ? 'Busy: wait for the current request to finish.'
          : null

  // A text equivalent of the 3D view, updated as its state changes.
  const where =
    mode === 'cylinder'
      ? `cylinder ${clamped.track} (track ${clamped.track} on all ${surfaces(cfg)} surfaces)`
      : mode === 'surface'
        ? `surface ${clamped.surface}`
        : mode === 'track'
          ? `track ${clamped.track} on surface ${clamped.surface}`
          : mode === 'sector'
            ? `sector ${clamped.sector} of track ${clamped.track}, surface ${clamped.surface}`
            : mode === 'block'
              ? `block ${block.block} (sectors ${block.first}–${block.last}) of track ${clamped.track}, surface ${clamped.surface}`
              : 'nothing'
  const viewLabel =
    `3D model of a hard disk with ${cfg.platters} platter${cfg.platters > 1 ? 's' : ''}, ${surfaces(cfg)} surfaces ` +
    `and ${cfg.tracks} tracks per surface. Highlighted: ${where}. Motor ${status.motor.replace('-', ' ')}; ` +
    `heads ${status.parked ? 'parked' : `over track ${status.headTrack ?? '—'}`}.`

  // What the screen reader hears: the current phase, then the last result.
  const liveText = busy
    ? PHASE_TEXT[status.phase]
    : last
      ? `Last ${last.kind}, track ${last.fromTrack} to ${last.target.track}: seek ${fmtMs(last.seekMs)}` +
        (last.kind === 'read'
          ? `, rotational delay ${fmtMs(last.rotationMs)}, transfer ${fmtMs(last.transferMs)}.`
          : '.')
      : 'Idle.'

  const realXfer = realTrackTransferMs(cfg.sectorsPerBlock, cfg.rpm)

  return (
    <div className={`dg dg-focus-${focus}`}>
      <div className="dg-stage">
        <div className="dg-viewport" ref={mountRef} aria-label={viewLabel} role="img">
          {failed && <p className="dg-fail">3D view could not start: {failed}</p>}
          {hover && (
            <div className="dg-tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
              Surface {hover.surface} · Track {hover.track} · Sector {hover.sector}
              <br />
              <span>click to select</span>
            </div>
          )}
        </div>
        <div className="dg-status">
          <StatusPill on={status.motor === 'on'} warn={status.motor.startsWith('spinning')}>
            Motor {status.motor.replace('-', ' ')} · {status.rpmNow.toLocaleString('en-US')} RPM
          </StatusPill>
          <StatusPill on={!status.parked}>
            Heads {status.parked ? 'parked' : `over track ${status.headTrack ?? '—'}`}
          </StatusPill>
          <StatusPill on={status.sectorUnderHead !== null}>
            Under head 0…{surfaces(cfg) - 1}: sector {status.sectorUnderHead ?? '—'}
          </StatusPill>
          <StatusPill on={busy} warn={busy}>
            {busy ? PHASE_TEXT[status.phase] : 'Idle'}
          </StatusPill>
        </div>
        <p className="dg-sr" aria-live="polite">
          {liveText}
        </p>
        <p className="dg-explain">
          <strong>{modeLabel}.</strong> {EXPLAIN[mode]}
        </p>
      </div>

      <div className="dg-panel">
        <Group title="Hardware controls">
          <div className="dg-row">
            <button
              type="button"
              className={motor ? 'btn dg-power dg-power--on' : 'btn dg-power'}
              onClick={() => setMotor((m) => !m)}
              aria-pressed={motor}
            >
              ⏻ {motor ? 'Spin down' : 'Spin up'}
            </button>
            <Segmented
              label="Spindle speed (RPM)"
              hideLabel
              value={cfg.rpm}
              options={[5400, 7200, 10000, 15000].map((r) => ({ value: r, label: `${r / 1000}k` }))}
              onChange={(rpm) => update({ rpm })}
            />
          </div>
          {showTiming && (
            <>
              <div className="dg-row">
                <button
                  type="button"
                  className="btn"
                  disabled={!status.ready}
                  onClick={() => sceneRef.current?.seek(clamped.track)}
                >
                  Seek to track {clamped.track}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!status.ready}
                  onClick={read}
                >
                  Read block {block.block}
                </button>
                <button type="button" className="btn" disabled={!status.ready} onClick={randomRead}>
                  Random read
                </button>
              </div>
              {notReady && <p className="dg-hint">{notReady}</p>}
              <label className="xk-select">
                <span className="xk-label">Slow motion</span>
                <select value={slowmo} onChange={(e) => setSlowmo(Number(e.target.value))}>
                  <option value={100}>1/100 speed</option>
                  <option value={250}>1/250 speed</option>
                  <option value={500}>1/500 speed</option>
                  <option value={1000}>1/1000 speed</option>
                </select>
              </label>
            </>
          )}
          <p className="dg-note">
            One revolution at {cfg.rpm.toLocaleString('en-US')} RPM takes {fmtMs(periodMs(cfg.rpm))}
            {showTiming && (
              <>
                ; shown {slowmo}× slower ({((periodMs(cfg.rpm) * slowmo) / 1000).toFixed(1)} s).
                Seek and rotational delay are timed as on a real drive; this toy disk has only{' '}
                {cfg.tracks} tracks, so each toy track stands for thousands of real ones.
              </>
            )}
            {!showTiming && '.'}
          </p>
        </Group>

        <Group title="Highlight">
          <Segmented
            label="Highlight"
            hideLabel
            value={mode}
            options={MODES.map((m) => ({ value: m.id, label: m.label }))}
            onChange={setMode}
            className="dg-modes"
          />
        </Group>

        <Group title="Selection">
          <RangeField
            label="Surface (head)"
            value={clamped.surface}
            min={0}
            max={surfaces(cfg) - 1}
            onChange={(surface) => setSel({ ...clamped, surface })}
            detail={`platter ${Math.floor(clamped.surface / 2)}, ${clamped.surface % 2 ? 'bottom' : 'top'}`}
          />
          <RangeField
            label="Track / cylinder"
            value={clamped.track}
            min={0}
            max={cfg.tracks - 1}
            onChange={(track) => setSel({ ...clamped, track })}
            detail={cfg.zoned ? `zone ${zoneOf(clamped.track, cfg)}, ${ns} sectors` : undefined}
          />
          <RangeField
            label="Sector"
            value={clamped.sector}
            min={0}
            max={ns - 1}
            onChange={(sector) => setSel({ ...clamped, sector })}
            detail={`block ${block.block} = sectors ${block.first}–${block.last}`}
          />
        </Group>

        {showGeometry && (
          <Group title="Geometry">
            <RangeField
              label="Platters"
              value={cfg.platters}
              min={1}
              max={5}
              onChange={(platters) => update({ platters })}
              detail={`${cfg.platters * 2} surfaces`}
            />
            <RangeField
              label="Tracks per surface"
              value={cfg.tracks}
              min={4}
              max={24}
              onChange={(tracks) => update({ tracks })}
            />
            <RangeField
              label={cfg.zoned ? 'Sectors (inner zone)' : 'Sectors per track'}
              value={cfg.sectors}
              min={4}
              max={32}
              step={4}
              onChange={(sectors) => update({ sectors })}
            />
            <Segmented
              label="Sectors per block"
              value={cfg.sectorsPerBlock}
              options={[1, 2, 4].map((n) => ({ value: n, label: `${n} × 512 B` }))}
              onChange={(sectorsPerBlock) => update({ sectorsPerBlock })}
            />
            <label className="xk-check">
              <input
                type="checkbox"
                checked={cfg.zoned}
                onChange={(e) => update({ zoned: e.target.checked })}
              />
              Zoned recording (outer tracks hold more sectors)
            </label>
          </Group>
        )}

        <Group title="View">
          <div className="dg-row">
            {(['iso', 'top', 'side'] satisfies ViewPreset[]).map((v) => (
              <button
                key={v}
                type="button"
                className="btn"
                onClick={() => sceneRef.current?.setView(v)}
              >
                {v === 'iso' ? '3/4 view' : v === 'top' ? 'Top' : 'Side'}
              </button>
            ))}
          </div>
          <label className="xk-check">
            <input
              type="checkbox"
              checked={exploded}
              onChange={(e) => setExploded(e.target.checked)}
            />
            Exploded stack
          </label>
          <label className="xk-check">
            <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />
            Labels
          </label>
        </Group>
      </div>

      <div className="dg-readouts">
        <Readout title="Selected location">
          <dl>
            <dt>Cylinder</dt>
            <dd>{clamped.track}</dd>
            <dt>Head / surface</dt>
            <dd>{clamped.surface}</dd>
            <dt>Sector</dt>
            <dd>
              {clamped.sector} of {ns}
            </dd>
            <dt>Block</dt>
            <dd>
              {block.block} ({cfg.sectorsPerBlock * 512} B)
            </dd>
          </dl>
          <p className="dg-note">
            Cylinder {clamped.track} = {surfaces(cfg)} tracks, one per surface, all reachable
            without moving the arm.
          </p>
        </Readout>

        {showGeometry && (
          <Readout title="Capacity of this toy disk">
            <p className="dg-calc">
              {surfaces(cfg)} surfaces × {cfg.tracks} tracks ×{' '}
              {cfg.zoned
                ? `~${Math.round(capacityBytes(cfg) / 512 / surfaces(cfg) / cfg.tracks)}`
                : cfg.sectors}{' '}
              sectors × 512 B
            </p>
            <p className="dg-big">{formatBytes(capacityBytes(cfg))}</p>
            <p className="dg-note">
              A real surface has many thousands of tracks, and a real track well over a thousand
              sectors (about {REAL_SECTORS_PER_TRACK} on the drive used in the text).
            </p>
          </Readout>
        )}

        {showTiming && (
          <Readout
            title={
              last
                ? `Last ${last.kind}: track ${last.fromTrack} → ${last.target.track}`
                : 'Last request'
            }
          >
            {last ? (
              <>
                <TimeBars
                  rows={[
                    ['Seek', last.seekMs, 'var(--hl-cylinder)'],
                    ['Rotational delay', last.rotationMs, 'var(--hl-track)'],
                    ['Transfer (toy track)', last.transferMs, 'var(--hl-sector)'],
                  ]}
                />
                <p className="dg-note">
                  Transfer is for this toy track of {ns} sectors, so it is about{' '}
                  {Math.round(REAL_SECTORS_PER_TRACK / ns)}× longer than on a real track.
                </p>
              </>
            ) : (
              <p className="dg-note">
                Press “Read block” to time a request: seek, then rotational delay, then transfer.
              </p>
            )}
          </Readout>
        )}

        {showTiming && (
          <Readout title="Average random read (computed)">
            <TimeBars
              rows={[
                ['Seek', avg.seek, 'var(--hl-cylinder)'],
                ['Rotational delay', avg.rotation, 'var(--hl-track)'],
                ['Transfer (real-size track)', realXfer, 'var(--hl-sector)'],
              ]}
            />
            <p className="dg-note">
              Averaged over every start and target track. The arm is tuned so a random seek averages
              about 9 ms, like the drive in the text; rotational delay is half a revolution;
              transfer is one {cfg.sectorsPerBlock * 512} B block on a ~{REAL_SECTORS_PER_TRACK}
              -sector track.
            </p>
          </Readout>
        )}
      </div>
    </div>
  )
}

const PHASE_TEXT: Record<LiveStatus['phase'], string> = {
  idle: 'Idle',
  load: 'Moving heads out of park position',
  park: 'Parking heads',
  seek: 'Seeking…',
  rotate: 'Rotational delay: waiting for the sector',
  transfer: 'Transferring data',
}

function StatusPill({ on, warn, children }: { on: boolean; warn?: boolean; children: ReactNode }) {
  return <span className={`dg-pill ${on ? 'on' : ''} ${warn ? 'warn' : ''}`}>{children}</span>
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="dg-group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  )
}

function Readout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="dg-readout">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

function TimeBars({ rows }: { rows: [string, number, string][] }) {
  const total = rows.reduce((s, r) => s + r[1], 0)
  return (
    <div className="dg-bars">
      <div className="dg-stack" aria-hidden="true">
        {rows.map(([name, ms, color]) => (
          <span key={name} style={{ flexGrow: ms, background: color }} />
        ))}
      </div>
      <table>
        <tbody>
          {rows.map(([name, ms, color]) => (
            <tr key={name}>
              <td>
                <i style={{ background: color }} /> {name}
              </td>
              <td>{fmtMs(ms)}</td>
              <td>{total > 0 ? pct(ms / total) : '0%'}</td>
            </tr>
          ))}
          <tr className="total">
            <td>Total</td>
            <td>{fmtMs(total)}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Percentage with one decimal below 1%, so a tiny share doesn't read as 0%. */
function pct(f: number) {
  const v = f * 100
  return v > 0 && v < 1 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`
}
