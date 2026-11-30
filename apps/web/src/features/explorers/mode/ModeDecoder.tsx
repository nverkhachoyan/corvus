import { useId, useState } from 'react'
import { Frame, Hint } from '../kit/Frame.tsx'
import { must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { decodeMode, FILE_TYPES, MODE_BITS, MODE_PRESETS, parseChmodOctal } from './mode.logic.ts'
import './mode-decoder.css'

/**
 * Interactive 16-bit `st_mode` decoder and encoder: connects the 16 binary
 * bits (4-bit file type + 3-bit special flags + 9-bit rwx permissions) to
 * 6-digit full octal, 4-digit chmod octal, the 10-character `ls -l` string,
 * and the POSIX <sys/stat.h> macros.
 */
export function ModeDecoder() {
  const [typeId, setTypeId] = useState<string>('dir')
  const [permBits, setPermBits] = useState<number>(0o1777)
  const [octalDraft, setOctalDraft] = useState<string>('1777')
  const [octalError, setOctalError] = useState<string | null>(null)
  const inputId = useId()

  const decoded = decodeMode(typeId, permBits)

  const applyPreset = (p: (typeof MODE_PRESETS)[number]) => {
    setTypeId(p.typeId)
    setPermBits(p.permBits)
    setOctalDraft(p.permBits.toString(8).padStart(4, '0'))
    setOctalError(null)
  }

  const toggleBit = (mask: number) => {
    const next = (permBits ^ mask) & 0o7777
    setPermBits(next)
    setOctalDraft(next.toString(8).padStart(4, '0'))
    setOctalError(null)
  }

  const handleOctalChange = (value: string) => {
    setOctalDraft(value)
    if (value.trim() === '') {
      setOctalError('Enter 1–4 octal digits (0–7).')
      return
    }
    const parsed = parseChmodOctal(value)
    if (parsed === null) {
      setOctalError('Only digits 0–7, up to 4 digits (e.g. 0644 or 1777).')
      return
    }
    setPermBits(parsed)
    setOctalError(null)
  }

  const activePresetId = MODE_PRESETS.find(
    (p) => p.typeId === typeId && p.permBits === permBits,
  )?.id

  const ariaSummary = `Interactive 16-bit st_mode decoder. Current mode is ${decoded.typeDef.label}, ls string ${decoded.lsString}, full st_mode octal ${decoded.fullOctal}, chmod octal ${decoded.chmodOctal}.`

  const octalGroups = [
    {
      head: 'File type (4 bits)',
      group: 'type' as const,
      digitLabel: 'bit 15',
      digit: decoded.octalDigits[0],
      bits: MODE_BITS.slice(0, 1),
    },
    {
      head: null,
      group: 'type' as const,
      digitLabel: 'bits 14–12',
      digit: decoded.octalDigits[1],
      bits: MODE_BITS.slice(1, 4),
    },
    {
      head: 'Special (3)',
      group: 'special' as const,
      digitLabel: 'special',
      digit: decoded.octalDigits[2],
      bits: MODE_BITS.slice(4, 7),
    },
    {
      head: 'Owner (3)',
      group: 'owner' as const,
      digitLabel: 'owner',
      digit: decoded.octalDigits[3],
      bits: MODE_BITS.slice(7, 10),
    },
    {
      head: 'Group (3)',
      group: 'group' as const,
      digitLabel: 'group',
      digit: decoded.octalDigits[4],
      bits: MODE_BITS.slice(10, 13),
    },
    {
      head: 'Others (3)',
      group: 'other' as const,
      digitLabel: 'others',
      digit: decoded.octalDigits[5],
      bits: MODE_BITS.slice(13, 16),
    },
  ]

  const renderHalf = (items: typeof octalGroups, halfClass: string, label: string) => (
    <fieldset className={`mdec-half ${halfClass}`}>
      <legend className="xk-visually-hidden">{label}</legend>
      {items.map((g) => (
        <div key={g.digitLabel} className={`mdec-octal-col mdec-col-${g.bits.length}`}>
          <div className={`mdec-col-bits mdec-cb-${g.bits.length}`}>
            {g.bits.map((b) => {
              const on = Boolean(decoded.fullMode & b.mask)
              if (b.group === 'type') {
                return (
                  <div
                    key={b.bit}
                    role="img"
                    className={`mdec-bit mdec-bit-type ${on ? 'on' : ''}`}
                    title={b.desc}
                    aria-label={`Bit ${b.bit} (${b.desc}): ${on ? 1 : 0} (set via file type selector)`}
                  >
                    <span className="mdec-bidx" aria-hidden="true">
                      {b.bit}
                    </span>
                    <span className="mdec-bval" aria-hidden="true">
                      {on ? '1' : '0'}
                    </span>
                    <span className="mdec-bname" aria-hidden="true">
                      {b.short}
                    </span>
                  </div>
                )
              }
              return (
                <button
                  key={b.bit}
                  type="button"
                  aria-pressed={on}
                  aria-label={`Bit ${b.bit} ${b.macro} (${b.desc}): ${on ? 'on' : 'off'}`}
                  title={`${b.macro}: ${b.desc}`}
                  className={`mdec-bit mdec-bit-${b.group} ${on ? 'on' : ''}`}
                  onClick={() => toggleBit(b.mask)}
                >
                  <span className="mdec-bidx">{b.bit}</span>
                  <span className="mdec-bval">{on ? '1' : '0'}</span>
                  <span className="mdec-bname">{b.short}</span>
                </button>
              )
            })}
          </div>
          <div className={`mdec-odigit mdec-g-${g.group}`}>
            <span className="mdec-oval">{g.digit}</span>
            <span className="mdec-olab">{g.digitLabel}</span>
          </div>
        </div>
      ))}
    </fieldset>
  )

  return (
    <Frame className="mdec" label={ariaSummary}>
      <div className="mdec-top">
        <Segmented
          label="Real presets"
          options={MODE_PRESETS.map((p) => ({
            value: p.id,
            label: <code>{p.label}</code>,
            detail: p.sublabel,
          }))}
          value={activePresetId ?? null}
          onChange={(id) =>
            applyPreset(
              must(
                MODE_PRESETS.find((p) => p.id === id),
                'preset',
              ),
            )
          }
          className="mdec-presets"
        />
      </div>

      <div className="mdec-controls">
        <Segmented
          label={
            <>
              File type (bits 15–12, mask <code>S_IFMT</code> = <code>0170000</code>)
            </>
          }
          options={FILE_TYPES.map((ft) => ({
            value: ft.id,
            label: (
              <>
                <span className="mdec-ls-badge">{ft.lsChar}</span> {ft.shortLabel}
              </>
            ),
          }))}
          value={typeId}
          onChange={setTypeId}
        />

        <div className="mdec-octal-box">
          <label htmlFor={inputId} className="xk-label">
            Octal mode (<code>chmod</code>)
          </label>
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={octalDraft}
            onChange={(e) => handleOctalChange(e.target.value)}
            aria-invalid={octalError !== null}
            placeholder="1777"
          />
          {octalError && <span className="mdec-err">{octalError}</span>}
        </div>
      </div>

      <div className="mdec-strip-wrap">
        <div className="mdec-groups-row" aria-hidden="true">
          <span className="mdec-ghead mdec-g-type" style={{ gridColumn: 'span 4' }}>
            File type (4 bits)
          </span>
          <span className="mdec-ghead mdec-g-special" style={{ gridColumn: 'span 3' }}>
            Special (3)
          </span>
          <span className="mdec-ghead mdec-g-owner" style={{ gridColumn: 'span 3' }}>
            Owner (3)
          </span>
          <span className="mdec-ghead mdec-g-group" style={{ gridColumn: 'span 3' }}>
            Group (3)
          </span>
          <span className="mdec-ghead mdec-g-other" style={{ gridColumn: 'span 3' }}>
            Others (3)
          </span>
        </div>

        <div className="mdec-halves">
          {renderHalf(
            octalGroups.slice(0, 3),
            'mdec-half-hi',
            'High 7 bits: file type and special bits',
          )}
          {renderHalf(
            octalGroups.slice(3, 6),
            'mdec-half-lo',
            'Low 9 bits: owner, group and others permissions',
          )}
        </div>
      </div>

      <div className="mdec-readout" aria-live="polite">
        <div className="mdec-nums">
          <div className="mdec-stat">
            <span className="mdec-stat-k">
              <code>ls -l</code> string
            </span>
            <code className="mdec-ls-str">
              {decoded.lsChars.map((c, i) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: the ten ls -l characters are positional
                  key={i}
                  className={`mdec-ch mdec-ch-${c.group} ${c.specialFlag ? 'special-on' : ''}`}
                >
                  {c.ch}
                </span>
              ))}
            </code>
          </div>
          <div className="mdec-stat">
            <span className="mdec-stat-k">
              Full <code>st_mode</code>
            </span>
            <code className="mdec-big">{decoded.fullOctal}</code>
            <span className="mdec-dim">({decoded.hex})</span>
          </div>
          <div className="mdec-stat">
            <span className="mdec-stat-k">
              <code>chmod</code> octal
            </span>
            <code className="mdec-big">{decoded.chmodOctal}</code>
          </div>
        </div>

        <div className="mdec-macros">
          <div>
            <span className="mdec-stat-k">File type test in C</span>
            <code>{decoded.typeDef.isMacro} == true </code>
            <span className="mdec-dim">
              (<code>(m &amp; S_IFMT) == {decoded.typeDef.ifMacro}</code>,{' '}
              <code>{decoded.typeDef.octalConst}</code>)
            </span>
          </div>
          <div>
            <span className="mdec-stat-k">Active mode masks</span>
            <code>
              {decoded.activeMasks.length > 0
                ? decoded.activeMasks.join(' | ')
                : '0 (no mode bits set)'}
            </code>
          </div>
        </div>

        <ul className="mdec-notes">
          {decoded.notes.map((n, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: notes are rebuilt whole on every change
            <li key={i}>{n}</li>
          ))}
        </ul>
      </div>

      <Hint>
        Click any of bits 11–0 to toggle it, choose a file type for bits 15–12, or type a 4-digit
        octal mode. Notice how bits 15–12 straddle two octal digits (bit 15 alone + bits 14–12),
        which is why <code>S_IFMT</code> is <code>0170000</code>.
      </Hint>
    </Frame>
  )
}
