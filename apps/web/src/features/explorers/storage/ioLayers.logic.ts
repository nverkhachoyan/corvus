/**
 * Data for the IoLayers explorer (the interactive counterpart of the book's
 * Figure 6-4, plus Linux's block layer, which the figure leaves out). Pure
 * data and one function that builds the trace of a call down the layers and
 * back up. No React here.
 *
 * Device-specific text is deliberately simple. The Linux driver names are
 * real (sd + libata + ahci for SATA, sd + usb-storage/uas for USB, nvme for
 * NVMe; see the kernel's Kconfig help texts cited in the section), but the
 * steps describe the kind of work each part does, not exact code paths.
 */

export type Call = 'read' | 'write' | 'lseek'
export type DeviceId = 'hdd' | 'nvme' | 'usb'
export type Dir = 'down' | 'up'

export interface Layer {
  id: 'user' | 'syscall' | 'kernel' | 'block' | 'driver' | 'controller' | 'hardware'
  name: string
  /** True for the layers that change when the device changes. */
  deviceSpecific: boolean
  /** True for a layer the book's Figure 6-4 does not show. */
  beyond?: boolean
}

export const LAYERS: Layer[] = [
  { id: 'user', name: 'User process', deviceSpecific: false },
  { id: 'syscall', name: 'System call interface', deviceSpecific: false },
  { id: 'kernel', name: 'Kernel: filesystem code', deviceSpecific: false },
  { id: 'block', name: 'Block layer (Linux)', deviceSpecific: false, beyond: true },
  { id: 'driver', name: 'Disk device driver', deviceSpecific: true },
  { id: 'controller', name: 'Disk controller', deviceSpecific: true },
  { id: 'hardware', name: 'Storage hardware', deviceSpecific: true },
]

const layerIndex = (id: Layer['id']): number => LAYERS.findIndex((l) => l.id === id)
const IDX: Record<Layer['id'], number> = {
  user: layerIndex('user'),
  syscall: layerIndex('syscall'),
  kernel: layerIndex('kernel'),
  block: layerIndex('block'),
  driver: layerIndex('driver'),
  controller: layerIndex('controller'),
  hardware: layerIndex('hardware'),
}

/** Index of the last device-independent layer; the driver interface sits below it. */
export const LAST_COMMON_INDEX = IDX.block
/** Index of the filesystem layer, where cached reads and lseek() turn round. */
export const KERNEL_INDEX = IDX.kernel

export interface Device {
  id: DeviceId
  label: string
  /** Short role shown on each device-specific row. */
  driver: string
  controller: string
  hardware: string
  down: { driver: string; controller: string; hardware: string }
  up: { hardware: string; controller: string; driver: string }
}

export const DEVICES: Device[] = [
  {
    id: 'hdd',
    label: 'SATA hard disk (spinning)',
    driver: 'Linux: sd (SCSI disk driver) → libata → ahci',
    controller: "SATA host controller + the drive's own controller",
    hardware: 'Platters, heads and actuator arm',
    down: {
      driver:
        "Three Linux modules share the driver's job: sd turns the request into a disk command (“read N sectors starting at sector S”), libata translates it into the ATA command set that SATA disks speak, and ahci hands it to the SATA host controller.",
      controller:
        "The command crosses the SATA cable to the drive's own controller, which works out which cylinder, head and sector hold sector S.",
      hardware:
        'The arm seeks to the cylinder, the drive waits for the sector to rotate under the head, and the head transfers the data. Seek and rotation cost milliseconds: the costs from Disk Geometry are paid here and nowhere else.',
    },
    up: {
      hardware: 'The sectors have passed under the head.',
      controller:
        "The controllers copy the data (or the write status) into main memory, then raise an interrupt: a hardware signal that makes the CPU pause and run the driver's handler.",
      driver:
        "The driver's interrupt handler checks the result and reports “request done” upward, through the same interface every disk driver uses.",
    },
  },
  {
    id: 'nvme',
    label: 'NVMe solid-state drive',
    driver: 'Linux: nvme',
    controller: 'SSD controller (on the drive)',
    hardware: 'NAND flash chips',
    down: {
      driver:
        'The nvme driver writes the command into a queue in main memory and signals the drive that a new command is waiting.',
      controller:
        "The SSD's controller fetches the command and looks up where sector S currently lives in its flash chips (it keeps its own map).",
      hardware:
        'The flash chips are read or programmed electronically. There is no arm and no rotation, so there is no seek time and no rotational delay.',
    },
    up: {
      hardware: 'The flash operation has finished.',
      controller:
        "The controller moves the data into main memory, posts a completion entry and raises an interrupt (a hardware signal that makes the CPU run the driver's handler).",
      driver:
        'The nvme driver collects the completion and reports “request done” upward, through the same interface every disk driver uses.',
    },
  },
  {
    id: 'usb',
    label: 'USB flash stick',
    driver: 'Linux: sd (SCSI disk driver) → usb-storage or uas',
    controller: "USB host controller + the stick's controller",
    hardware: 'NAND flash chip',
    down: {
      driver:
        'sd builds the same kind of disk command it would for a SATA disk; usb-storage (or uas on newer devices) wraps it in a USB message for the USB host controller.',
      controller:
        'The message travels over the USB bus to the stick, whose small controller maps sector S to a place in its flash chip.',
      hardware: 'The flash chip is read or programmed. As in the SSD, nothing moves mechanically.',
    },
    up: {
      hardware: 'The flash operation has finished.',
      controller:
        "The reply travels back over USB; the host controller puts it in main memory and raises an interrupt (a hardware signal that makes the CPU run the driver's handler).",
      driver:
        'The driver unwraps the reply and reports “request done” upward, through the same interface every disk driver uses.',
    },
  },
]

export interface Step {
  layer: number
  dir: Dir
  text: string
}

interface CallText {
  user: string
  syscall: string
  kernel: string
  /** Replaces `kernel` (and ends the downward trip) when the cache is on. */
  kernelCached?: string
  block: string
  blockUp: string
  kernelUp: string
  /** Replaces `kernelUp` when the cache is on. */
  kernelUpCached?: string
  syscallUp: string
  userUp: string
}

const CALL_TEXT: Record<Call, CallText> = {
  read: {
    user: 'The process calls read(fd, buf, 4096): “give me the next 4096 bytes of this open file”. It names a file descriptor, never a device.',
    syscall:
      'The call traps into the kernel. The system call and its arguments look exactly the same whatever kind of disk holds the file.',
    kernel:
      "The filesystem works out which disk sectors hold the bytes at the file's current offset. They are not in memory, so it asks for them to be read.",
    kernelCached:
      'The filesystem works out which disk sectors hold the bytes, finds that the kernel already has them in its buffer cache in memory. Nothing below this row is needed.',
    block:
      "The block layer queues the request and, if a request for the neighbouring sectors is already waiting, merges the two into one. Then it passes the request to the disk's driver through the standard driver interface.",
    blockUp:
      'The block layer marks the request complete and wakes the kernel code that was waiting for it.',
    kernelUp:
      "The kernel copies the bytes into the process's buffer (keeping a copy in its cache) and advances the file offset.",
    kernelUpCached:
      "The kernel copies the bytes from its cache into the process's buffer and advances the file offset.",
    syscallUp: 'The kernel returns from the system call with the number of bytes read.',
    userUp:
      'read() returns 4096. The process got its data without knowing what kind of device supplied it.',
  },
  write: {
    user: 'The process calls write(fd, buf, 4096): “store these 4096 bytes at the current position in this open file”.',
    syscall:
      'The call traps into the kernel. The system call and its arguments look exactly the same whatever kind of disk holds the file.',
    kernel:
      'The filesystem decides which disk sectors will hold the bytes (allocating space if the file grows) and asks for them to be written.',
    kernelCached:
      "The filesystem copies the bytes into the kernel's buffer cache and marks them “not yet on disk”. write() can return now; the kernel sends them down the layers later, by exactly the path shown with the cache switched off.",
    block:
      "The block layer queues the write, merging it with any waiting request for the neighbouring sectors, and passes it to the disk's driver through the standard driver interface.",
    blockUp:
      'The block layer marks the request complete and wakes the kernel code that was waiting for it.',
    kernelUp: 'The kernel records the new file size if it changed and advances the file offset.',
    syscallUp: 'The kernel returns from the system call with the number of bytes written.',
    userUp: 'write() returns 4096, whatever device the bytes went to.',
  },
  lseek: {
    user: 'The process calls lseek(fd, 8192, SEEK_SET): “make byte 8192 the current position in this open file”.',
    syscall: 'The call traps into the kernel, exactly as read() and write() do.',
    kernel:
      "The kernel stores 8192 as the open file's new offset, a number in kernel memory. No data has to move, so no request is made: every row below this one stays idle.",
    block: '',
    blockUp: '',
    kernelUp: 'The new offset is recorded with the open file.',
    syscallUp: 'The kernel returns from the system call with the new offset.',
    userUp:
      'lseek() returns 8192. The next read() or write() will start there; only then might the disk get involved.',
  },
}

/** True when this call on this setting never gets past the filesystem layer. */
export function stopsInKernel(call: Call, cached: boolean): boolean {
  return call === 'lseek' || cached
}

/** The full trace of one call on one device: down the stack, then back up. */
export function buildSteps(call: Call, deviceId: DeviceId, cached = false): Step[] {
  const c = CALL_TEXT[call]
  const d = must(
    DEVICES.find((x) => x.id === deviceId),
    'device',
  )
  const short = stopsInKernel(call, cached)
  const steps: Step[] = [
    { layer: IDX.user, dir: 'down', text: c.user },
    { layer: IDX.syscall, dir: 'down', text: c.syscall },
    {
      layer: IDX.kernel,
      dir: 'down',
      text: call !== 'lseek' && cached && c.kernelCached ? c.kernelCached : c.kernel,
    },
  ]
  if (!short) {
    steps.push(
      { layer: IDX.block, dir: 'down', text: c.block },
      { layer: IDX.driver, dir: 'down', text: d.down.driver },
      { layer: IDX.controller, dir: 'down', text: d.down.controller },
      { layer: IDX.hardware, dir: 'down', text: d.down.hardware },
      { layer: IDX.hardware, dir: 'up', text: d.up.hardware },
      { layer: IDX.controller, dir: 'up', text: d.up.controller },
      { layer: IDX.driver, dir: 'up', text: d.up.driver },
      { layer: IDX.block, dir: 'up', text: c.blockUp },
    )
  }
  steps.push(
    {
      layer: IDX.kernel,
      dir: 'up',
      text: call !== 'lseek' && cached && c.kernelUpCached ? c.kernelUpCached : c.kernelUp,
    },
    { layer: IDX.syscall, dir: 'up', text: c.syscallUp },
    { layer: IDX.user, dir: 'up', text: c.userUp },
  )
  return steps
}

/** Short role line shown on a row; only the device-specific rows change. */
export function roleOf(layer: Layer, d: Device): string {
  switch (layer.id) {
    case 'user':
      return 'Your program: calls read(), write(), lseek() on file descriptors'
    case 'syscall':
      return 'The doorway into the kernel'
    case 'kernel':
      return 'Files, offsets and the buffer cache; turns file positions into disk sectors'
    case 'block':
      return 'Queues and merges requests, then calls any driver the same way'
    case 'driver':
      return d.driver
    case 'controller':
      return d.controller
    case 'hardware':
      return d.hardware
  }
}

import { must } from '../kit/lookup.ts'
