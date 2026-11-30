import { useEffect, useMemo, useRef, useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at, must, oneOf } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { StepButtons } from '../kit/StepButtons.tsx'
import {
  buildSteps,
  type Call,
  DEVICES,
  type DeviceId,
  LAST_COMMON_INDEX,
  LAYERS,
  roleOf,
  stopsInKernel,
} from './ioLayers.logic.ts'
import './io-layers.css'

/**
 * The layers between a process and a disk (the interactive counterpart of
 * the book's Figure 6-4, with Linux's block layer added). The reader picks a
 * system call and a device, optionally switches on the kernel's buffer
 * cache, and steps the request down the stack and the result back up. Only
 * the driver, controller and hardware rows change with the device.
 */

const CALLS: { id: Call; label: string }[] = [
  { id: 'read', label: 'read()' },
  { id: 'write', label: 'write()' },
  { id: 'lseek', label: 'lseek()' },
]

const STEP_MS = 1800

export function IoLayers() {
  const [call, setCall] = useState<Call>('read')
  const [device, setDevice] = useState<DeviceId>('hdd')
  const [cached, setCached] = useState(false)
  const [step, setStep] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [flash, setFlash] = useState(0)
  const timer = useRef<number | undefined>(undefined)

  const steps = useMemo(() => buildSteps(call, device, cached), [call, device, cached])
  const dev = must(
    DEVICES.find((d) => d.id === device),
    'device',
  )
  const cur = step >= 0 ? steps[Math.min(step, steps.length - 1)] : null
  const done = step >= steps.length - 1
  const short = stopsInKernel(call, cached)

  useEffect(() => {
    if (!playing) return
    timer.current = window.setTimeout(() => {
      if (step >= steps.length - 1) setPlaying(false)
      else setStep((s) => s + 1)
    }, STEP_MS)
    return () => window.clearTimeout(timer.current)
  }, [playing, step, steps.length])

  const restart = () => {
    setStep(-1)
    setPlaying(false)
  }
  const chooseCall = (c: Call) => {
    setCall(c)
    restart()
  }
  const chooseDevice = (d: DeviceId) => {
    if (d === device) return
    setDevice(d)
    setFlash((f) => f + 1)
  }

  const play = () => {
    if (playing) return setPlaying(false)
    if (done || step < 0) setStep(0)
    setPlaying(true)
  }

  const idleWhy = call === 'lseek' ? 'not used by lseek()' : 'not needed: cache hit'
  const caption = cur
    ? `Step ${step + 1} of ${steps.length}, ${at(LAYERS, cur.layer).name}, ${cur.dir === 'down' ? 'request going down' : 'result coming back up'}: ${cur.text}`
    : `Ready: ${call}() on a ${dev.label}${call !== 'lseek' && cached ? ', buffer cache on' : ''}. Press Next or Play to send the call down the layers.`

  return (
    <Frame
      className="io"
      label={`Layered diagram from a user process down to the storage hardware, showing ${call}() on a ${dev.label}. The four layers above the driver are the same for every device; the driver, controller and hardware change.${short ? ' In this setting the call turns round in the kernel and the lower layers stay idle.' : ''}`}
    >
      <div className="io-controls">
        <Segmented
          label="System call"
          options={CALLS.map((c) => ({ value: c.id, label: <code>{c.label}</code> }))}
          value={call}
          onChange={chooseCall}
        />
        <label className="xk-select">
          <span className="xk-label">Device</span>
          <select
            value={device}
            onChange={(e) =>
              chooseDevice(
                oneOf(
                  DEVICES.map((d) => d.id),
                  e.target.value,
                ),
              )
            }
          >
            {DEVICES.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="xk-check">
          <input
            type="checkbox"
            checked={cached}
            disabled={call === 'lseek'}
            onChange={(e) => {
              setCached(e.target.checked)
              restart()
            }}
          />
          Use the kernel's buffer cache
        </label>
        <StepButtons
          step={step}
          count={steps.length}
          first={-1}
          onStep={(s) => {
            setPlaying(false)
            setStep(s)
          }}
        >
          <button type="button" className="btn" onClick={play} aria-pressed={playing}>
            {playing ? 'Pause' : done ? 'Replay' : 'Play'}
          </button>
          <button type="button" className="btn" onClick={restart} disabled={step < 0}>
            Reset
          </button>
        </StepButtons>
      </div>

      <ol className="io-stack">
        {LAYERS.map((layer, i) => {
          const active = cur?.layer === i
          const idle = short && i > LAYERS.findIndex((l) => l.id === 'kernel')
          return (
            <li key={layer.id} className="io-li">
              {i === LAST_COMMON_INDEX + 1 && (
                <div className="io-iface" aria-hidden="true">
                  <span>standard driver interface: the same for every disk driver</span>
                </div>
              )}
              <div
                className={[
                  'io-row',
                  layer.deviceSpecific ? 'dev' : 'same',
                  cur && active ? `active ${cur.dir}` : '',
                  idle ? 'idle' : '',
                ].join(' ')}
              >
                <div className="io-row-head">
                  <span className="io-name">{layer.name}</span>
                  <span className={`io-tag ${layer.deviceSpecific ? 'dev' : 'same'}`}>
                    {layer.deviceSpecific ? 'changes with device' : 'same for every device'}
                  </span>
                  {layer.beyond && <span className="io-tag beyond">not in Figure 6-4</span>}
                </div>
                <span
                  key={layer.deviceSpecific ? `${device}-${flash}` : layer.id}
                  className={`io-role ${layer.deviceSpecific && flash ? 'flash' : ''}`}
                >
                  {roleOf(layer, dev)}
                  {idle && ` (${idleWhy})`}
                </span>
                {cur && active && (
                  <span className="io-packet" aria-hidden="true">
                    {cur.dir === 'down' ? '▼ request' : '▲ result'}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ol>

      <Caption>{caption}</Caption>
      <Hint>
        Switch the device in the middle of a trace: the top four rows never change. Driver names are
        the real Linux ones; the steps are simplified.
      </Hint>
    </Frame>
  )
}
