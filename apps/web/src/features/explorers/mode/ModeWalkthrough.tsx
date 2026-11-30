import { useState } from 'react'
import { Frame } from '../kit/Frame.tsx'
import { InlineCode } from '../kit/InlineCode.tsx'
import { at } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { StepButtons } from '../kit/StepButtons.tsx'
import { WALKTHROUGH_STEPS } from './modeWalkthrough.logic.ts'
import './mode-walkthrough.css'

/**
 * Steppable annotated walkthrough of the `lstat()` example program design
 * (stat(2) EXAMPLES, book pp. 274–276), showing short excerpts alongside
 * real regular-file vs symlink outputs.
 */
export function ModeWalkthrough() {
  const [stepIdx, setStepIdx] = useState(0)
  const [sample, setSample] = useState<'regular' | 'symlink'>('symlink')

  const step = at(WALKTHROUGH_STEPS, stepIdx)
  const outputText = sample === 'regular' ? step.outputRegular : step.outputSymlink

  const ariaLabel = `Annotated walkthrough of the lstat example program, step ${stepIdx + 1} of ${WALKTHROUGH_STEPS.length}: ${step.title}, showing ${
    sample === 'regular' ? 'regular file /etc/hosts' : 'symbolic link /etc/os-release'
  } output.`

  return (
    <Frame className="mw" label={ariaLabel}>
      <Segmented
        label="Walkthrough step"
        hideLabel
        options={WALKTHROUGH_STEPS.map((s, idx) => ({ value: idx, label: s.shortTitle }))}
        value={stepIdx}
        onChange={setStepIdx}
        className="mw-nav"
      />

      <div className="mw-head">
        <div>
          <span className="mw-title">{step.title}</span>
          <span className="mw-ref">{step.sourceLabel}</span>
        </div>
        <StepButtons step={stepIdx} count={WALKTHROUGH_STEPS.length} onStep={setStepIdx} />
      </div>

      <div className="mw-grid" aria-live="polite">
        <div className="mw-code-col">
          <pre className="mw-pre">
            <code>{step.excerpt}</code>
          </pre>
          <div className="mw-out">
            <div className="mw-out-head">
              <Segmented
                label="Output at this step, for"
                options={[
                  { value: 'regular', label: <code>/etc/hosts</code> },
                  {
                    value: 'symlink',
                    label: (
                      <>
                        <code>/etc/os-release</code> (symlink)
                      </>
                    ),
                  },
                ]}
                value={sample}
                onChange={setSample}
              />
            </div>
            <pre className="mw-out-pre">
              <code>{outputText}</code>
            </pre>
          </div>
        </div>

        <div className="mw-notes-col">
          <dl className="mw-dl">
            {step.annotations.map((a, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: annotations of a fixed step, in order
              <div key={i}>
                <dt>
                  <code>{a.what}</code>
                </dt>
                <dd>
                  <InlineCode text={a.why} />
                </dd>
              </div>
            ))}
          </dl>
          {step.pitfall && (
            <p className="mw-pitfall">
              <strong>Book note:</strong> <InlineCode text={step.pitfall} />
            </p>
          )}
        </div>
      </div>
    </Frame>
  )
}
