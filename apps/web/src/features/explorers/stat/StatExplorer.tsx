import { useState } from 'react'
import { Frame, Hint } from '../kit/Frame.tsx'
import { InlineCode } from '../kit/InlineCode.tsx'
import { at } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { ORIGIN_LABELS, STAT_SAMPLES, type StatSampleId } from './stat.logic.ts'
import './stat-explorer.css'

type FileChoice = 'hosts' | 'os-release' | 'dev-null'

/**
 * Interactive mapper from real `stat(1)` output lines to `struct stat` fields.
 * The reader picks one of three real files (regular file, symlink with a
 * follow/no-follow toggle, or character device) and clicks any token in the
 * output to inspect its C member name, system data type, raw value, and origin.
 */
export function StatExplorer() {
  const [fileChoice, setFileChoice] = useState<FileChoice>('hosts')
  const [followLink, setFollowLink] = useState(false)
  const [selectedId, setSelectedId] = useState<string>('blocks')

  const sampleId: StatSampleId =
    fileChoice === 'os-release'
      ? followLink
        ? 'os-release-target'
        : 'os-release-link'
      : fileChoice

  const sample = STAT_SAMPLES[sampleId]
  const activeField =
    sample.fields[selectedId] ?? sample.fields.size ?? at(Object.values(sample.fields), 0)

  const pickFile = (next: FileChoice) => {
    setFileChoice(next)
    if (next === 'dev-null') {
      setSelectedId('rdev')
    } else if (next === 'os-release') {
      setSelectedId('size')
    } else if (selectedId === 'rdev') {
      setSelectedId('blocks')
    }
  }

  const summaryLabel = `Interactive stat output explorer showing ${sample.command}. Currently inspecting ${activeField.label}: ${
    activeField.structField
      ? `struct stat member ${activeField.structField} of type ${activeField.cType}`
      : 'not stored in struct stat'
  }.`

  return (
    <Frame className="stx" label={summaryLabel}>
      <div className="stx-bar">
        <Segmented
          label="Real file"
          options={[
            { value: 'hosts', label: <code>/etc/hosts</code> },
            {
              value: 'os-release',
              label: <code>/etc/os-release</code>,
              detail: 'symlink',
            },
            { value: 'dev-null', label: <code>/dev/null</code> },
          ]}
          value={fileChoice}
          onChange={pickFile}
        />

        {fileChoice === 'os-release' && (
          <Segmented
            label="Symbolic link handling"
            options={[
              {
                value: false,
                label: (
                  <>
                    <code>lstat()</code> / <code>stat</code>
                  </>
                ),
              },
              {
                value: true,
                label: (
                  <>
                    <code>stat()</code> / <code>stat -L</code>
                  </>
                ),
              },
            ]}
            value={followLink}
            onChange={setFollowLink}
          />
        )}
      </div>

      <div className="stx-layout">
        <section className="stx-term" aria-label="Clickable stat command output">
          <div className="stx-term-head">
            <code className="stx-cmd">{sample.command}</code>
            <span className="stx-syscall">{sample.syscallLabel}</span>
          </div>
          <div className="stx-lines">
            {sample.lines.map((line, li) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: output lines of a fixed sample, in order
              <div key={li} className="stx-line">
                <span className="stx-pre">{line.prefix}</span>
                {line.tokens.map((tok) => {
                  const f = sample.fields[tok.fieldId]
                  if (!f) return null
                  const isSelected = activeField.id === f.id
                  const notInStat = f.structField === null
                  return (
                    <span key={tok.fieldId} className="stx-tok-wrap">
                      {tok.prefix && <span className="stx-pre">{tok.prefix}</span>}
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        className={[
                          'stx-tok',
                          isSelected ? 'selected' : '',
                          notInStat ? 'outside' : '',
                          f.differsOnFollow ? 'differs' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => setSelectedId(f.id)}
                      >
                        {f.display}
                      </button>
                    </span>
                  )
                })}
              </div>
            ))}
          </div>
          <p className="stx-legend">
            Click any highlighted value above. Dashed outline = not in <code>struct stat</code>.
            {fileChoice === 'os-release' && ' Amber dot = changes when following the link.'}
          </p>
        </section>

        <div className="stx-card" aria-live="polite">
          <div className="stx-card-head">
            <span className="stx-card-title">{activeField.label}</span>
            <span className={`stx-origin stx-origin-${activeField.origin}`}>
              {ORIGIN_LABELS[activeField.origin]}
            </span>
          </div>

          <dl className="stx-meta">
            <div>
              <dt>
                <code>struct stat</code> field
              </dt>
              <dd>
                {activeField.structField ? (
                  <code>{activeField.structField}</code>
                ) : (
                  <span className="stx-absent">None — not in struct stat</span>
                )}
              </dd>
            </div>
            <div>
              <dt>System data type</dt>
              <dd>{activeField.cType ? <code>{activeField.cType}</code> : <span>—</span>}</dd>
            </div>
            <div>
              <dt>Raw value</dt>
              <dd>
                <code>{activeField.rawValue}</code>
              </dd>
            </div>
            <div>
              <dt>Where it lives</dt>
              <dd>{activeField.originLabel}</dd>
            </div>
          </dl>

          <p className="stx-meaning">
            <InlineCode text={activeField.meaning} />
          </p>
          <p className="stx-note">
            <strong>Watch out:</strong> <InlineCode text={activeField.note} />
          </p>
        </div>
      </div>

      <Hint>
        {sample.summary} Output captured read-only on a Linux system (GNU coreutils{' '}
        <code>stat</code>); older coreutils formats <code>Device:</code> as hex/decimal instead of{' '}
        <code>major,minor</code>.
      </Hint>
    </Frame>
  )
}
