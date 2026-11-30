import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { RangeField } from '../kit/RangeField.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import './surface-map.css'

/**
 * A flat, single-surface diagram: tracks, sectors, blocks and clusters.
 * Plays the role of the book's Figure 6-1, but lets the reader change the
 * grouping and point at pieces to name them.
 */

type Unit = 'track' | 'sector' | 'block' | 'cluster'

const UNITS: { id: Unit; label: string }[] = [
  { id: 'track', label: 'Track' },
  { id: 'sector', label: 'Sector' },
  { id: 'block', label: 'Block' },
  { id: 'cluster', label: 'Cluster' },
]

const SIZE = 340
const C = SIZE / 2
const R_OUT = 160
const R_IN = 52

function arc(r0: number, r1: number, a0: number, a1: number) {
  // Angles in radians, clockwise from 12 o'clock (like a clock face).
  const p = (r: number, a: number) =>
    [C + r * Math.sin(a), C - r * Math.cos(a)].map((n) => n.toFixed(2)).join(' ')
  const large = a1 - a0 > Math.PI ? 1 : 0
  if (a1 - a0 >= Math.PI * 2 - 1e-9) {
    // Full ring: two half arcs per edge, drawn even-odd.
    return [
      `M ${p(r1, 0)} A ${r1} ${r1} 0 1 1 ${p(r1, Math.PI)} A ${r1} ${r1} 0 1 1 ${p(r1, 0)} Z`,
      `M ${p(r0, 0)} A ${r0} ${r0} 0 1 0 ${p(r0, Math.PI)} A ${r0} ${r0} 0 1 0 ${p(r0, 0)} Z`,
    ].join(' ')
  }
  return `M ${p(r1, a0)} A ${r1} ${r1} 0 ${large} 1 ${p(r1, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 ${large} 0 ${p(r0, a0)} Z`
}

export function SurfaceMap() {
  const [tracks, setTracks] = useState(5)
  const [sectors, setSectors] = useState(8)
  const [perBlock, setPerBlock] = useState(2)
  const [perCluster, setPerCluster] = useState(2)
  const [unit, setUnit] = useState<Unit>('block')
  const [at, setAt] = useState({ track: 1, sector: 2 })

  const w = (R_OUT - R_IN) / tracks
  const d = (Math.PI * 2) / sectors
  const sectorsPerCluster = perBlock * perCluster

  // Which sectors (on the pointed-at track) belong to the highlighted unit?
  const span: readonly [number, number] = (() => {
    if (unit === 'track') return [0, sectors - 1]
    const n = unit === 'sector' ? 1 : unit === 'block' ? perBlock : sectorsPerCluster
    const first = Math.floor(at.sector / n) * n
    return [first, Math.min(sectors - 1, first + n - 1)]
  })()

  const r1 = R_OUT - at.track * w
  const r0 = r1 - w
  const block = Math.floor(at.sector / perBlock)
  const cluster = Math.floor(at.sector / sectorsPerCluster)

  const caption = {
    track: `Track ${at.track}: all ${sectors} sectors at this radius.`,
    sector: `Sector ${at.sector} of track ${at.track}: 512 bytes, the unit the hardware addresses.`,
    block: `Block ${block} of track ${at.track}: sectors ${span[0]}–${span[1]}, ${perBlock * 512} bytes, the smallest unit transferred.`,
    cluster: `Cluster ${cluster} of track ${at.track}: blocks ${cluster * perCluster}–${cluster * perCluster + perCluster - 1} (sectors ${span[0]}–${span[1]}).`,
  }[unit]

  return (
    <Frame className="sm">
      <div className="sm-body">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-label={`Disk surface with ${tracks} tracks of ${sectors} sectors. ${caption}`}
        >
          <circle cx={C} cy={C} r={R_OUT + 6} className="sm-platter" />
          {Array.from({ length: tracks }, (_, t) =>
            Array.from({ length: sectors }, (_, k) => {
              const o = R_OUT - t * w
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: pointing is a shortcut; the controls and caption carry the same
                <path
                  // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its track and sector
                  key={`${t}-${k}`}
                  d={arc(o - w, o, k * d, (k + 1) * d)}
                  className="sm-cell"
                  onPointerEnter={() => setAt({ track: t, sector: k })}
                  onClick={() => setAt({ track: t, sector: k })}
                />
              )
            }),
          )}
          <path
            d={arc(r0, r1, span[0] * d, (span[1] + 1) * d)}
            className={`sm-hl ${unit}`}
            fillRule="evenodd"
          />
          {unit !== 'track' &&
            unit !== 'sector' &&
            Array.from({ length: span[1] - span[0] }, (_, i) => {
              const a = (span[0] + i + 1) * d
              const inner = [C + r0 * Math.sin(a), C - r0 * Math.cos(a)]
              const outer = [C + r1 * Math.sin(a), C - r1 * Math.cos(a)]
              return (
                <line
                  // biome-ignore lint/suspicious/noArrayIndexKey: dividers are positions on the arc, fixed for a given span
                  key={i}
                  x1={inner[0]}
                  y1={inner[1]}
                  x2={outer[0]}
                  y2={outer[1]}
                  className="sm-divider"
                />
              )
            })}
          <circle cx={C} cy={C} r={R_IN - 8} className="sm-hub" />
          <text x={C} y={C + 4} textAnchor="middle" className="sm-hub-text">
            spindle
          </text>
          {Array.from({ length: sectors }, (_, k) => {
            const a = (k + 0.5) * d
            return (
              <text
                // biome-ignore lint/suspicious/noArrayIndexKey: sector numbers are the positions themselves
                key={k}
                x={C + (R_OUT + 1) * Math.sin(a)}
                y={C - (R_OUT + 1) * Math.cos(a) + 3}
                textAnchor="middle"
                className="sm-num"
              >
                {k}
              </text>
            )
          })}
        </svg>

        <div className="sm-controls">
          <Segmented
            label="Highlight"
            options={UNITS.map((u) => ({ value: u.id, label: u.label }))}
            value={unit}
            onChange={setUnit}
          />
          <RangeField
            label="Tracks"
            value={tracks}
            min={2}
            max={8}
            onChange={(v) => {
              setTracks(v)
              setAt((a) => ({ ...a, track: Math.min(a.track, v - 1) }))
            }}
          />
          <RangeField
            label="Sectors per track"
            value={sectors}
            min={4}
            max={24}
            step={4}
            onChange={(v) => {
              setSectors(v)
              setAt((a) => ({ ...a, sector: Math.min(a.sector, v - 1) }))
            }}
          />
          <RangeField
            label="Sectors per block"
            value={perBlock}
            min={1}
            max={4}
            onChange={setPerBlock}
          />
          <RangeField
            label="Blocks per cluster"
            value={perCluster}
            min={1}
            max={3}
            onChange={setPerCluster}
          />
          <Caption>{caption}</Caption>
          <Hint>Point at or tap the surface to move the highlight.</Hint>
        </div>
      </div>
    </Frame>
  )
}
