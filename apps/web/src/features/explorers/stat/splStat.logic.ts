/**
 * Numbers for the spl_stat walkthrough, measured with statx() on 2026-11-24.
 * /bin/sh and /usr/bin/ls are on the same btrfs (the mask shape matches
 * statxMaskModel's /usr/bin/ls profile). /proc/uptime does not return birth.
 * Sizes are what stat printed: the link's size is 4 (the bytes in "bash"),
 * and stat -L printed 1543096 for the target.
 */

export interface FileView {
  typeWord: string
  /** Permission letters, without the type character. */
  perms: string
  /** Type character plus perms, the 10-character ls string. */
  ls: string
  modeOctal: string
  size: number
  /** stx_blocks, in 512-byte units. */
  blocks: number
  io: number
  /** STATX_BTIME set in stx_mask when the book's default mask is used. */
  birth: boolean
}

export interface Scenario {
  id: 'ls' | 'sh' | 'uptime'
  path: string
  /** Link text, when this path is a symbolic link. */
  target: string | null
  alone: FileView
  /** Metadata after the call follows the link. Null when the path is not a link. */
  followed: FileView | null
}

const regular = (
  size: number,
  blocks: number,
  perms: string,
  modeOctal: string,
  io: number,
  birth: boolean,
): FileView => ({
  typeWord: 'regular file',
  perms,
  ls: `-${perms}`,
  modeOctal,
  size,
  blocks,
  io,
  birth,
})

export const SCENARIOS: Scenario[] = [
  {
    id: 'ls',
    path: '/usr/bin/ls',
    target: null,
    alone: regular(153448, 304, 'rwxr-xr-x', '0755', 4096, true),
    followed: null,
  },
  {
    id: 'sh',
    path: '/bin/sh',
    target: 'bash',
    alone: {
      typeWord: 'symbolic link',
      perms: 'rwxrwxrwx',
      ls: 'lrwxrwxrwx',
      modeOctal: '0777',
      size: 4,
      blocks: 8,
      io: 4096,
      birth: true,
    },
    followed: regular(1543096, 3016, 'rwxr-xr-x', '0755', 4096, true),
  },
  {
    id: 'uptime',
    path: '/proc/uptime',
    target: null,
    alone: regular(0, 0, 'r--r--r--', '0444', 1024, false),
    followed: null,
  },
]

export const STEPS = [
  { id: 'init', title: 'Initialise' },
  { id: 'option', title: 'The -L option' },
  { id: 'call', title: 'The statx call' },
  { id: 'file', title: 'The File: line' },
  { id: 'print', title: 'print_statx' },
  { id: 'helpers', title: 'Helpers' },
] as const

export type StepId = (typeof STEPS)[number]['id']

export function viewOf(scenario: Scenario, follow: boolean): FileView {
  if (follow && scenario.followed) return scenario.followed
  return scenario.alone
}

/** -L clears the flag. It changes the result only when the path is a link. */
export function follows(scenario: Scenario, dashL: boolean): boolean {
  return dashL && scenario.target !== null
}

export function allocatedBytes(view: FileView): number {
  return view.blocks * 512
}

export type Producer = 'main' | 'print' | 'helper'

export interface PreviewLine {
  producer: Producer
  /** Which function's text this is: main, print_statx, or mode2str. */
  who: string
  label: string
  value: string
}

/**
 * The lines version 1 would print for this path and -L setting.
 * Device is unconditional in print_statx, but the number is a local
 * device id, so the preview says only that the line is filled.
 */
export function previewLines(scenario: Scenario, dashL: boolean): PreviewLine[] {
  const view = viewOf(scenario, dashL)
  const file =
    scenario.target && !follows(scenario, dashL)
      ? `${scenario.path} -> ${scenario.target}`
      : scenario.path
  return [
    { producer: 'main', who: 'main', label: 'File', value: file },
    { producer: 'print', who: 'print_statx', label: 'Size', value: String(view.size) },
    { producer: 'print', who: 'print_statx', label: 'Blocks', value: String(view.blocks) },
    { producer: 'print', who: 'print_statx', label: 'IO Block', value: String(view.io) },
    { producer: 'print', who: 'print_statx', label: 'Device', value: 'filled, no mask test' },
    {
      producer: 'print',
      who: 'print_statx',
      label: 'Birth',
      value: view.birth ? 'returned' : 'not returned',
    },
    { producer: 'helper', who: 'mode2str', label: 'Access', value: view.ls },
  ]
}
