import { useMemo, useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import {
  BOOK_BITS,
  BOOK_MASK,
  hex4,
  maskRows,
  PRESETS,
  PROFILES,
  type ProfileId,
  returnedMask,
  statusLabel,
} from './statxMask.logic.ts'
import './statx-mask.css'

/**
 * Request mask versus stx_mask for three measured files. The default is
 * /proc/uptime with the book's mask, where birth is requested and not returned.
 */

export function StatxMask() {
  const [profileId, setProfileId] = useState<ProfileId>('uptime')
  const [request, setRequest] = useState(BOOK_MASK)
  const profile = must(
    PROFILES.find((p) => p.id === profileId),
    'profile',
  )

  const got = returnedMask(profile, request)
  const rows = useMemo(() => maskRows(profile, request), [profile, request])
  const missing = rows.filter((r) => r.status === 'missing').map((r) => r.id)
  const extra = rows.filter((r) => r.status === 'extra').map((r) => r.id)

  const toggle = (bit: number) => {
    setRequest((r) => (r & bit ? r & ~bit : r | bit))
  }

  const caption =
    `${profile.path} on ${profile.fs}. Request ${hex4(request)}, stx_mask ${hex4(got)}. ` +
    (missing.length ? `Missing: ${missing.join(', ')}. ` : 'Nothing requested is missing. ') +
    (extra.length ? `Extra: ${extra.join(', ')}. ` : 'No extra mask bits. ') +
    `IO block ${profile.blksize}. The I/O block and the containing-device ids are filled with no request bit.`

  return (
    <Frame className="statx" label={caption}>
      <div className="statx-controls">
        <Segmented
          label="File"
          stack
          options={PROFILES.map((p) => ({
            value: p.id,
            label: p.path,
            detail: `${p.fs} · ${p.kind}`,
          }))}
          value={profileId}
          onChange={setProfileId}
        />
        <Segmented
          label="Request mask"
          options={PRESETS.map((preset) => ({ value: preset.mask, label: preset.label }))}
          value={request}
          onChange={setRequest}
        />

        <fieldset className="xk-field statx-bits">
          <legend className="xk-label">Book's mask bits</legend>
          {BOOK_BITS.map((bit) => (
            <label key={bit.id} className="xk-check">
              <input
                type="checkbox"
                checked={(request & bit.bit) !== 0}
                onChange={() => toggle(bit.bit)}
              />
              {bit.id}
            </label>
          ))}
        </fieldset>
      </div>

      <div className="statx-results">
        <p className="statx-hex">
          <span>
            request <b>{hex4(request)}</b>
          </span>
          <span>
            stx_mask <b>{hex4(got)}</b>
          </span>
          <span>{request === got ? 'equal' : 'not equal'}</span>
        </p>
        <ul className="statx-rows">
          {rows.map((row) => (
            <li key={row.id} className={row.status}>
              <code>{row.id}</code>
              <span className="field">{row.field}</span>
              <span className="state">{statusLabel(row.status)}</span>
            </li>
          ))}
        </ul>
        <p className="statx-always">
          <code>stx_blksize</code> is {profile.blksize.toLocaleString('en-US')} on this file. No
          mask bit selects it, and it was filled for every request, including a mask of zero. The
          containing-device ids, <code>stx_dev_major</code> and <code>stx_dev_minor</code>, are
          filled the same way. Their number is local, so it is not shown.{' '}
          <code>stx_rdev_major</code> and <code>stx_rdev_minor</code> are not in that unconditional
          set.
          {((got & 0x200) !== 0 || (got & 0x400) !== 0) && (
            <>
              {' '}
              Size {profile.size.toLocaleString('en-US')} bytes, blocks{' '}
              {profile.blocks.toLocaleString('en-US')} (512-byte units
              {profile.blocks > 0
                ? `, ${(profile.blocks * 512).toLocaleString('en-US')} bytes`
                : ''}
              ).
            </>
          )}
        </p>
      </div>

      <div className="statx-caption">
        <Caption>{caption}</Caption>
      </div>
      <p className="statx-measured">{profile.measured}</p>
      <div className="statx-note">
        <Hint>
          Snapshot of one kernel on 2026-11-24, not a promise about every filesystem. Mount id and
          subvolume are fields added after the book's mask list; they are shown when this call
          returned them. The checkboxes only cover the bits the book lists.
        </Hint>
      </div>
    </Frame>
  )
}
