import { useState } from 'react'
import { Caption, Frame, Hint } from '../kit/Frame.tsx'
import { at, must } from '../kit/lookup.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { StepButtons } from '../kit/StepButtons.tsx'
import {
  allocatedBytes,
  follows,
  type PreviewLine,
  previewLines,
  SCENARIOS,
  type Scenario,
  STEPS,
  type StepId,
  viewOf,
} from './splStat.logic.ts'
import './spl-stat-walk.css'

/**
 * Steppable control flow of the book's first spl_stat: main decides the
 * mask and the -L flag, statx fills a buffer, print_statx prints a line
 * only when stx_mask says the field was filled.
 */

function comma(n: number): string {
  return n.toLocaleString('en-US')
}

function formatLine(line: PreviewLine): string {
  if (line.label === 'Size' || line.label === 'Blocks' || line.label === 'IO Block') {
    return comma(Number(line.value))
  }
  return line.value
}

/** The step that owns this producer gets a stronger background. The colour stays. */
function lineClass(line: PreviewLine, step: StepId): string {
  const hot =
    (step === 'file' && line.producer === 'main') ||
    (step === 'print' && line.producer === 'print') ||
    (step === 'helpers' && line.producer === 'helper')
  return hot ? `${line.producer} hot` : line.producer
}

function stageCopy(
  step: StepId,
  scenario: Scenario,
  dashL: boolean,
): { title: string; body: string; points: string[] } {
  const follow = follows(scenario, dashL)
  const view = viewOf(scenario, dashL)
  const flag = dashL ? '0 (follow)' : 'AT_SYMLINK_NOFOLLOW'
  switch (step) {
    case 'init':
      return {
        title: 'main sets the mask before it sees a path',
        body: "The book's default mask is STATX_BASIC_STATS | STATX_BTIME. Every slot of to_print is set to 1. The flag that will be passed as statx's third argument starts as AT_SYMLINK_NOFOLLOW, so a symbolic link is described as itself.",
        points: [
          'mask = STATX_BASIC_STATS | STATX_BTIME',
          'to_print[i] = 1 for all 13 slots',
          'flags start at AT_SYMLINK_NOFOLLOW',
          'setlocale(LC_TIME, "") so later timestamps follow the locale',
        ],
      }
    case 'option':
      return {
        title: dashL ? '-L clears the no-follow flag' : 'No -L, so the flag stays',
        body: dashL
          ? 'Finding -L sets the flag variable to 0. The same variable is what main passes to statx and what it later compares with AT_SYMLINK_NOFOLLOW. Clearing it means the call follows a link.'
          : 'With no -L the flag stays AT_SYMLINK_NOFOLLOW. On a path that is not a link, either setting describes the same file.',
        points: [
          `-${dashL ? 'L is on' : 'L is off'}`,
          `flags passed to statx: ${flag}`,
          scenario.target
            ? 'This path is a symbolic link, so the flag chooses which file is described.'
            : 'This path is not a link, so -L does not change the file that comes back.',
        ],
      }
    case 'call':
      return {
        title: 'One statx per path argument',
        body: `main calls statx(AT_FDCWD, "${scenario.path}", flags, mask, &buffer). AT_FDCWD plus a path that may be absolute or relative is the form the book settles on. A return less than 0 prints an error and skips the path. This path succeeds.`,
        points: [
          `path = ${scenario.path}`,
          `flags = ${flag}`,
          follow
            ? 'The call followed the link, so the buffer describes the target.'
            : 'The buffer describes the path itself.',
          `stx_mode says: ${view.typeWord}`,
        ],
      }
    case 'file': {
      const line =
        scenario.target && !follow ? `${scenario.path} -> ${scenario.target}` : scenario.path
      return {
        title: 'The File: line is decided before print_statx',
        body:
          scenario.target && !follow
            ? 'stx_mode says this is a link and the flag is still AT_SYMLINK_NOFOLLOW, so main calls readlink and prints path, an arrow, and the target. The size in the buffer is the length of that target string, with no terminating null.'
            : follow
              ? "The flag is 0, so statx followed the link. S_ISLNK is false on the buffer, and main prints the path alone. The numbers below are the target's."
              : 'The path is not a symbolic link, so main prints the path alone and then the buffer.',
        points: [
          `File: ${line}`,
          `size ${comma(view.size)} bytes`,
          `blocks ${comma(view.blocks)} × 512 = ${comma(allocatedBytes(view))} bytes`,
          `type ${view.typeWord}, mode ${view.modeOctal} / ${view.ls}`,
        ],
      }
    }
    case 'print':
      return {
        title: 'print_statx trusts stx_mask, not the request',
        body: 'Size, blocks, inode, links, mode, owner, group and the times are printed only when the matching bit is set in stx_mask. Version 1 receives to_print, the array main passes as what2print, and does not consult it. The I/O block and the Device line (stx_dev_major / stx_dev_minor) are printed with no mask test. Device type (stx_rdev_*) is printed only when STATX_TYPE is set.',
        points: [
          `IO block ${comma(view.io)} is printed with no test`,
          'Device: is also printed with no test. The number is a local device id, so it is not shown here.',
          view.birth
            ? 'STATX_BTIME is set, so a Birth line is printed'
            : 'STATX_BTIME is clear, so no Birth line is printed',
          'A zero in an unfilled time field is not a time. The bit is what says the field was filled.',
        ],
      }
    case 'helpers':
      return {
        title: 'Five helpers cover what printf cannot format alone',
        body: 'Size and link count are printed with a cast and a conversion. Mode letters, names, the combined device id, and a nanosecond timestamp each need a helper. The helpers do not decide whether a line appears. The mask test does that first.',
        points: [
          `mode2str → ${view.ls} from the mode word`,
          'uid2name / gid2name → getpwuid / getgrgid, or an empty string',
          'ids2hexdecstr → major and minor as hex/decimal via makedev',
          'print_time → two strftime calls, because struct tm has no sub-second field',
        ],
      }
  }
}

export function SplStatWalk() {
  const [scenarioId, setScenarioId] = useState<Scenario['id']>('sh')
  const [dashL, setDashL] = useState(false)
  const [step, setStep] = useState(0)
  const scenario = must(
    SCENARIOS.find((s) => s.id === scenarioId),
    'scenario',
  )
  const current = at(STEPS, step)
  const copy = stageCopy(current.id, scenario, dashL)
  const view = viewOf(scenario, dashL)
  const lines = previewLines(scenario, dashL)
  const birth = must(
    lines.find((line) => line.label === 'Birth'),
    'Birth line',
  )

  const caption =
    `Step ${step + 1} of ${STEPS.length}, ${current.title}. ` +
    `${scenario.path}${dashL ? ' with -L' : ''}. ` +
    `File: ${at(lines, 0).value}. Size ${comma(view.size)}. Birth ${birth.value}. ` +
    copy.title

  return (
    <Frame className="spl-stat" label={caption}>
      <div className="spl-stat-controls">
        <Segmented
          label="Path argument"
          stack
          options={SCENARIOS.map((s) => ({
            value: s.id,
            label: s.path,
            detail: s.target ? `symlink → ${s.target}` : s.alone.typeWord,
          }))}
          value={scenarioId}
          onChange={setScenarioId}
        />
        <label className="xk-check">
          <input type="checkbox" checked={dashL} onChange={(e) => setDashL(e.target.checked)} />
          Pass <code>-L</code> (follow a symbolic link)
        </label>
        <Segmented
          label="Step"
          options={STEPS.map((s, i) => ({ value: i, label: `${i + 1}. ${s.title}` }))}
          value={step}
          onChange={setStep}
        />
      </div>

      <div className="spl-stat-stage">
        <StepButtons step={step} count={STEPS.length} onStep={setStep} />
        <ul className="spl-stat-preview" aria-label="spl_stat output for this path">
          {lines.map((line) => (
            <li key={line.label} className={lineClass(line, current.id)}>
              <span>
                {line.label}: {formatLine(line)}
              </span>
              <span className="who">{line.who}</span>
            </li>
          ))}
        </ul>
        <ul className="spl-stat-key" aria-hidden="true">
          <li className="main">main</li>
          <li className="print">print_statx</li>
          <li className="helper">mode2str</li>
        </ul>
        <div className="spl-stat-card">
          <h3>{copy.title}</h3>
          <p>{copy.body}</p>
          <ul>
            {copy.points.map((point) => (
              <li key={point} className="spl-stat-k">
                {point}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="spl-stat-caption">
        <Caption>{caption}</Caption>
      </div>
      <div className="spl-stat-note">
        <Hint>
          Version 1. Colour marks who writes the line: main writes File, print_statx writes Size,
          Blocks, the I/O block, Device and Birth, and mode2str formats Access. Sizes were measured
          on 2026-11-24. Device numbers are omitted.
        </Hint>
      </div>
    </Frame>
  )
}
