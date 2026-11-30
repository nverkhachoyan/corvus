import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { Segmented } from '../kit/Segmented.tsx'
import {
  type LocalityLayout,
  type MediaKind,
  PERF_GROUPS,
  PERF_TRACKS,
  simulateDirectoryRead,
  TRACKS_PER_GROUP,
} from './fsPerf.logic.ts'
import './fs-perf.css'

/**
 * Interactive seek-locality simulator for Section 6.5 (Performance Considerations).
 * Reuses diskModel.ts (40-track, 7200 RPM toy disk) to compare reading six files
 * in one directory under a single inode table at track 0 vs ext2/3/4 block groups,
 * with toggles for cached inodes and SSD media.
 */
export function LocalitySim() {
  const [layout, setLayout] = useState<LocalityLayout>('single-table')
  const [inodesCached, setInodesCached] = useState(false)
  const [media, setMedia] = useState<MediaKind>('hdd')

  const single = simulateDirectoryRead('single-table', inodesCached, media)
  const grouped = simulateDirectoryRead('block-groups', inodesCached, media)
  const active = layout === 'single-table' ? single : grouped

  const maxOverhead = Math.max(single.totalOverheadMs, grouped.totalOverheadMs, 1)
  const inodeTrack = layout === 'single-table' ? 0 : 20
  const dataTracks = new Set(active.hops.filter((h) => h.what === 'data').map((h) => h.toTrack))

  // Build SVG path showing arm travel across the 40 tracks over the sequence of disk reads
  const diskHops = active.hops.filter((h) => !h.cached)
  const svgW = 600
  const svgH = 128
  const padX = 20
  const padY = 16
  const xOf = (track: number) => padX + (track / (PERF_TRACKS - 1)) * (svgW - 2 * padX)
  const yOf = (i: number, total: number) =>
    total <= 1 ? svgH / 2 : padY + (i / (total - 1)) * (svgH - 2 * padY)

  const points: { x: number; y: number; what: 'start' | 'inode' | 'data'; track: number }[] = [
    { x: xOf(0), y: padY, what: 'start', track: 0 },
  ]
  diskHops.forEach((h, idx) => {
    points.push({
      x: xOf(h.toTrack),
      y: yOf(idx + 1, diskHops.length + 1),
      what: h.what,
      track: h.toTrack,
    })
  })

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const savedPct =
    single.totalOverheadMs > 0
      ? ((single.totalOverheadMs - grouped.totalOverheadMs) / single.totalOverheadMs) * 100
      : 0

  const summary = `Reading 6 files in one directory on a ${media === 'hdd' ? '7200 RPM toy HDD' : 'SSD'} with ${
    inodesCached ? 'cached inodes' : 'cold cache'
  }: single inode table moves ${single.totalTracksMoved} tracks (${single.totalOverheadMs.toFixed(
    1,
  )} ms overhead) vs block groups ${grouped.totalTracksMoved} tracks (${grouped.totalOverheadMs.toFixed(1)} ms overhead).`

  return (
    <Frame className="fsp" label={summary}>
      <div className="fsp-controls">
        <Segmented
          label="Filesystem layout"
          options={[
            { value: 'single-table', label: 'Single inode table (old Unix)' },
            { value: 'block-groups', label: 'Block groups (ext2/3/4)' },
          ]}
          value={layout}
          onChange={setLayout}
        />
        <Segmented
          label="Storage medium"
          options={[
            { value: 'hdd', label: '7200 RPM HDD' },
            { value: 'ssd', label: 'SSD (no arm)' },
          ]}
          value={media}
          onChange={setMedia}
        />
        <label className="xk-check">
          <input
            type="checkbox"
            checked={inodesCached}
            onChange={(e) => setInodesCached(e.target.checked)}
          />
          Inodes cached in RAM
        </label>
      </div>

      <p className="fsp-eyebrow">
        40-track toy disk — blue = inode table, green = data blocks of /proj/a.c … f.c
      </p>
      <div className="fsp-axis">
        <span>Track 0 (outer edge)</span>
        <span>Track 39 (inner edge)</span>
      </div>
      <div className="fsp-disk-bar" aria-hidden="true">
        {Array.from({ length: PERF_TRACKS }, (_, t) => {
          const isInode = t === inodeTrack
          const isData = dataTracks.has(t)
          const inGroup4 = layout === 'block-groups' && t >= 20 && t < 25
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: track numbers are the identity
              key={t}
              className={`fsp-track${inGroup4 ? ' group-hi' : ''}${isInode ? ' inode' : ''}${isData ? ' data' : ''}`}
              title={`Track ${t}`}
            >
              {isInode ? 'I' : isData ? 'D' : ''}
            </div>
          )
        })}
      </div>
      {layout === 'block-groups' && (
        <div className="fsp-group-labels" aria-hidden="true">
          {Array.from({ length: PERF_GROUPS }, (_, g) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: group numbers are the identity
            <span key={g} style={{ fontWeight: g === 4 ? 700 : 400 }}>
              G{g}
            </span>
          ))}
        </div>
      )}

      <div className="fsp-svg-wrap">
        <p className="fsp-eyebrow" style={{ marginBottom: '0.2rem' }}>
          Arm path over time (top = start at track 0 → bottom = last data block)
        </p>
        <svg
          className="fsp-svg"
          viewBox={`0 0 ${svgW} ${svgH}`}
          role="img"
          aria-label={`Arm path for ${
            layout === 'single-table' ? 'single inode table' : 'block groups'
          }: ${active.diskReads} disk reads across ${active.totalTracksMoved} toy tracks.`}
        >
          {layout === 'block-groups' && (
            <rect
              x={xOf(20) - 4}
              y={4}
              width={xOf(20 + TRACKS_PER_GROUP - 1) - xOf(20) + 8}
              height={svgH - 8}
              rx={4}
              fill="var(--accent-soft)"
              opacity={0.55}
            />
          )}
          <polyline
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeDasharray={media === 'ssd' ? '4 4' : undefined}
            points={polyline}
          />
          {points.map((p, i) => (
            <circle
              // biome-ignore lint/suspicious/noArrayIndexKey: points of one fixed path, in order
              key={i}
              cx={p.x}
              cy={p.y}
              r={p.what === 'start' ? 3.5 : 4.5}
              fill={
                p.what === 'start'
                  ? 'var(--text-muted)'
                  : p.what === 'inode'
                    ? 'var(--hl-head)'
                    : 'var(--hl-sector)'
              }
            />
          ))}
        </svg>
      </div>

      <div className="fsp-grid">
        {[
          { id: 'single-table' as const, title: 'Single inode table (track 0)', data: single },
          {
            id: 'block-groups' as const,
            title: 'Block groups (Group 4: tracks 20–24)',
            data: grouped,
          },
        ].map(({ id, title, data }) => {
          const seekW = (data.totalSeekMs / maxOverhead) * 100
          const rotW = (data.totalRotationMs / maxOverhead) * 100
          return (
            <div key={id} className={`fsp-card${layout === id ? ' selected' : ''}`}>
              <h4>{title}</h4>
              <p className="fsp-big">
                {media === 'ssd' ? '0.0 ms mechanical' : `${data.totalOverheadMs.toFixed(1)} ms`}
              </p>
              <div className="fsp-bar-track" aria-hidden="true">
                <div className="fsp-bar-fill" style={{ width: `${Math.min(100, seekW + rotW)}%` }}>
                  <span
                    className="fsp-bar-seek"
                    style={{
                      width: `${data.totalOverheadMs > 0 ? (data.totalSeekMs / data.totalOverheadMs) * 100 : 0}%`,
                    }}
                  />
                  <span
                    className="fsp-bar-rot"
                    style={{
                      width: `${data.totalOverheadMs > 0 ? (data.totalRotationMs / data.totalOverheadMs) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
              <ul className="fsp-meta">
                <li>Reads: {data.diskReads}</li>
                <li>Tracks crossed: {data.totalTracksMoved}</li>
                <li>Seek: {data.totalSeekMs.toFixed(1)} ms</li>
                <li>Rotation: {data.totalRotationMs.toFixed(1)} ms</li>
              </ul>
            </div>
          )
        })}
      </div>

      <Caption>
        {media === 'ssd'
          ? `On an SSD there is no arm and no platter, so mechanical seek and rotation drop to 0 ms in both layouts. Both still issue ${active.diskReads} storage reads (caching inodes cuts that in half, from 12 to 6), and keeping blocks adjacent still lets the kernel merge requests into fewer, larger transfers.`
          : `With ${inodesCached ? 'inodes cached in RAM' : 'a cold cache'}, block groups cut total arm travel from ${
              single.totalTracksMoved
            } toy tracks down to ${grouped.totalTracksMoved} and reduce mechanical overhead from ${single.totalOverheadMs.toFixed(
              1,
            )} ms to ${grouped.totalOverheadMs.toFixed(1)} ms (${savedPct.toFixed(
              1,
            )}% less). Notice that rotational delay (${active.totalRotationMs.toFixed(
              1,
            )} ms across ${active.diskReads} reads) is unaffected by layout — only caching removes those reads.`}
      </Caption>
      <Hint>
        Toy 40-track, 7200 RPM disk using the same seekMs() and flat half-revolution (about 4.17 ms)
        model as Disk Geometry and Disk Drivers and Partitions; transfer time for one 4 KiB block
        (about 0.04 ms on the real Barracuda from Disk Geometry) is omitted.
      </Hint>
    </Frame>
  )
}
