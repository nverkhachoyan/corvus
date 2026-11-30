/**
 * Imperative three.js scene for the 3D hard-disk explorer. The React component
 * (DiskGeometry3D.tsx) owns the UI state and drives this class through its
 * setters and commands; the scene reports back through callbacks.
 *
 * Time: the scene keeps a simulated "disk clock" in milliseconds. Each frame,
 * real elapsed time is divided by `slowmo`, so the reported seek and
 * rotational delay follow real-drive mechanics while the animation plays
 * slowly enough to watch. Transfer is timed on the toy track, which has far
 * fewer sectors than a real one, so it is much longer than on a real drive.
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import {
  blockOf,
  type DiskConfig,
  GEOM,
  periodMs,
  type Selection,
  sectorAtAngle,
  sectorsOnTrack,
  seekMs,
  surfaces,
  TAU,
  trackAtRadius,
  trackBounds,
  trackMid,
  transferMs,
} from './disk.logic.ts'

export type HighlightMode = 'none' | 'surface' | 'track' | 'cylinder' | 'sector' | 'block'
export type ViewPreset = 'iso' | 'top' | 'side'
export type MotorState = 'off' | 'spinning-up' | 'on' | 'spinning-down'
export type Phase = 'idle' | 'load' | 'park' | 'seek' | 'rotate' | 'transfer'

export interface LiveStatus {
  motor: MotorState
  rpmNow: number
  phase: Phase
  parked: boolean
  headTrack: number | null
  sectorUnderHead: number | null
  ready: boolean
}

export interface OpResult {
  kind: 'seek' | 'read'
  target: Selection
  fromTrack: number
  seekMs: number
  rotationMs: number
  transferMs: number
}

export interface HoverInfo extends Selection {
  x: number
  y: number
}

export interface SceneCallbacks {
  onStatus: (s: LiveStatus) => void
  onOpDone: (r: OpResult) => void
  onHover: (h: HoverInfo | null) => void
  onPick: (s: Selection) => void
}

// ---- layout constants (scene units) ---------------------------------------
const THICK = 0.05
const GAP = 0.46
const GAP_EXPLODED = 0.95
const HEAD_FLY = 0.016 // slider height above the surface
const ARM_OFFSET = 0.05 // arm height above the surface
const PIVOT_D = 2.95
const PIVOT_A = 0.75 // back-right of the spindle, behind the platters from the default view
const ARM_L = 2.65
const SPINDLE_R = 0.42
const LOAD_MS = 12 // head load/unload, disk time
const SPIN_UP_REAL_MS = 1600

const COLORS = {
  platter: 0xc7ccd4,
  lines: 0x39424d,
  index: 0xe11d48,
  surface: 0x38bdf8,
  track: 0xf59e0b,
  cylinder: 0x8b5cf6,
  sector: 0x10b981,
  block: 0xef4444,
  head: 0x2563eb,
  ok: 0x22c55e,
}

const polar = (r: number, a: number, y = 0) =>
  new THREE.Vector3(r * Math.cos(a), y, -r * Math.sin(a))
const angleOf = (v: THREE.Vector3) => Math.atan2(-v.z, v.x)
const mod = (a: number, m: number) => ((a % m) + m) % m
const smooth = (t: number) => t * t * (3 - 2 * t)

const PIVOT = polar(PIVOT_D, PIVOT_A)

/** Arm rotation that places the head tip at radius r from the spindle. */
function armAngle(r: number): number {
  const c = (r * r - PIVOT_D * PIVOT_D - ARM_L * ARM_L) / (2 * PIVOT_D * ARM_L)
  return PIVOT_A - Math.acos(Math.max(-1, Math.min(1, c)))
}

/** World angle (spindle frame, platter not rotated) of the head at radius r. */
function headWorldAngle(r: number): number {
  return angleOf(PIVOT.clone().add(polar(ARM_L, armAngle(r))))
}

interface Op {
  kind: 'seek' | 'read' | 'load' | 'park'
  phase: Phase
  elapsed: number
  dur: number
  r0: number
  r1: number
  target?: Selection
  fromTrack: number
  result: { seekMs: number; rotationMs: number; transferMs: number }
}

export class DiskScene {
  private container: HTMLElement
  private cb: SceneCallbacks
  private renderer: THREE.WebGLRenderer
  private labelRenderer: CSS2DRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private lastFrame = performance.now()
  private raycaster = new THREE.Raycaster()

  private stack = new THREE.Group() // rebuilt on config change, static
  private platters = new THREE.Group() // rotates with the spindle
  private arm = new THREE.Group() // rotates about the actuator pivot
  private hl = new THREE.Group() // highlights that rotate (child of platters)
  private hlStatic = new THREE.Group() // highlights that don't (cylinder shell)
  private opGroup = new THREE.Group() // target block of a running read
  private platterMeshes: THREE.Mesh[] = []
  private headMats: THREE.MeshStandardMaterial[] = []
  private labels: CSS2DObject[] = []

  private cfg: DiskConfig
  private sel: Selection = { surface: 0, track: 0, sector: 0 }
  private mode: HighlightMode = 'track'
  private exploded = false
  private showLabels = true
  private slowmo = 250

  private motorOn: boolean
  private spin: number // 0..1 fraction of full speed
  private theta = 0
  private headR: number = GEOM.parkR
  private op: Op | null = null
  private doneFlash = 0

  private raf = 0
  private visible = true
  private lastStatus = 0
  private resizeObs: ResizeObserver
  private visObs: IntersectionObserver
  private down: { x: number; y: number } | null = null

  constructor(container: HTMLElement, cfg: DiskConfig, cb: SceneCallbacks, motorOn: boolean) {
    this.container = container
    this.cfg = cfg
    this.cb = cb
    this.motorOn = motorOn
    this.spin = motorOn ? 1 : 0
    if (motorOn) this.headR = trackMid(0, cfg)

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    container.appendChild(this.renderer.domElement)

    this.labelRenderer = new CSS2DRenderer()
    const ld = this.labelRenderer.domElement
    ld.className = 'dg-label-layer'
    container.appendChild(ld)

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.minDistance = 3
    this.controls.maxDistance = 18
    this.setView('iso')

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    const key = new THREE.DirectionalLight(0xffffff, 1.2)
    key.position.set(4, 8, 5)
    this.scene.add(key, new THREE.AmbientLight(0xffffff, 0.25))

    this.platters.add(this.hl)
    this.scene.add(this.stack, this.platters, this.arm, this.hlStatic)
    this.arm.position.copy(PIVOT)
    this.platters.add(this.opGroup)

    this.build()

    this.resizeObs = new ResizeObserver(() => this.resize())
    this.resizeObs.observe(container)
    this.resize()
    this.visObs = new IntersectionObserver((entries) => {
      this.visible = entries.some((e) => e.isIntersecting)
      if (this.visible && !this.raf) {
        this.lastFrame = performance.now()
        this.loop()
      }
    })
    this.visObs.observe(container)

    const el = this.renderer.domElement
    el.addEventListener('pointermove', this.onPointerMove)
    el.addEventListener('pointerdown', this.onPointerDown)
    el.addEventListener('pointerup', this.onPointerUp)
    el.addEventListener('pointerleave', this.onPointerLeave)

    this.loop()
  }

  // ---- public API -----------------------------------------------------------

  setConfig(cfg: DiskConfig) {
    this.cfg = cfg
    this.cancelOp()
    if (!this.isParked()) {
      const t = trackAtRadius(this.headR, cfg) ?? 0
      this.headR = trackMid(t, cfg)
    }
    this.sel = this.clampSel(this.sel)
    this.build()
  }

  setSelection(sel: Selection) {
    this.sel = this.clampSel(sel)
    this.buildHighlights()
  }

  setMode(mode: HighlightMode) {
    this.mode = mode
    this.buildHighlights()
  }

  setExploded(on: boolean) {
    this.exploded = on
    this.build()
  }

  setLabels(on: boolean) {
    this.showLabels = on
    for (const l of this.labels) l.visible = on
  }

  setSlowmo(n: number) {
    this.slowmo = n
  }

  setMotor(on: boolean) {
    if (on === this.motorOn) return
    this.motorOn = on
    this.cancelOp()
    if (!on && !this.isParked()) this.startOp('park', GEOM.parkR, LOAD_MS)
  }

  setView(v: ViewPreset) {
    const views: Record<ViewPreset, [number, number, number]> = {
      iso: [1.4, 6.2, 8.6],
      top: [0.5, 10.5, -0.3],
      side: [0.5, 0.6, 9.4],
    }
    const [x, y, z] = views[v]
    this.camera.position.set(x, y, z)
    this.controls.target.set(0.5, -0.5, -0.3)
    this.controls.update()
  }

  /** Move the heads to a track (cylinder) without transferring data. */
  seek(track: number) {
    if (!this.isReady()) return
    const target = { ...this.sel, track }
    this.startSeek('seek', target)
  }

  /** Seek, wait for the block to rotate under the head, then transfer it. */
  read(sel: Selection) {
    if (!this.isReady()) return
    this.sel = this.clampSel(sel)
    this.buildHighlights()
    this.startSeek('read', this.sel)
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.resizeObs.disconnect()
    this.visObs.disconnect()
    this.controls.dispose()
    const el = this.renderer.domElement
    el.removeEventListener('pointermove', this.onPointerMove)
    el.removeEventListener('pointerdown', this.onPointerDown)
    el.removeEventListener('pointerup', this.onPointerUp)
    el.removeEventListener('pointerleave', this.onPointerLeave)
    this.scene.traverse((o) => this.disposeObject(o))
    this.scene.environment?.dispose()
    this.renderer.dispose()
    el.remove()
    this.labelRenderer.domElement.remove()
  }

  // ---- building geometry ----------------------------------------------------

  private gap() {
    return this.exploded ? GAP_EXPLODED : GAP
  }

  private platterY(p: number) {
    return ((this.cfg.platters - 1) / 2 - p) * this.gap()
  }

  /** y of a recording surface; even = top side of its platter. */
  private surfaceY(s: number) {
    const y = this.platterY(Math.floor(s / 2))
    return s % 2 === 0 ? y + THICK / 2 : y - THICK / 2
  }

  private sideSign(s: number) {
    return s % 2 === 0 ? 1 : -1
  }

  private clear(group: THREE.Group) {
    for (const child of [...group.children]) {
      if (child === this.hl || child === this.opGroup) continue
      group.remove(child)
      child.traverse((o) => this.disposeObject(o))
    }
  }

  private disposeObject(o: THREE.Object3D) {
    if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points) {
      o.geometry.dispose()
      const mat: THREE.Material | THREE.Material[] = o.material
      if (Array.isArray(mat)) {
        for (const x of mat) x.dispose()
      } else mat.dispose()
    }
    if (o instanceof CSS2DObject) o.element.remove()
  }

  private label(text: string, cls = '') {
    const div = document.createElement('div')
    div.className = `dg-label ${cls}`
    div.textContent = text
    const obj = new CSS2DObject(div)
    obj.visible = this.showLabels
    this.labels.push(obj)
    return obj
  }

  private build() {
    this.labels = this.labels.filter((l) => {
      // Labels are re-created below; remove the old ones from the DOM now.
      l.removeFromParent()
      l.element.remove()
      return false
    })
    this.clear(this.stack)
    this.clear(this.platters)
    this.clear(this.arm)
    this.platterMeshes = []
    this.headMats = []

    const n = this.cfg.platters
    const top = this.platterY(0) + THICK / 2
    const bottom = this.platterY(n - 1) - THICK / 2

    // Chassis and motor housing.
    const baseY = bottom - 0.42
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(6.2, 0.1, 5.6),
      new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.4, roughness: 0.75 }),
    )
    chassis.position.set(0.7, baseY, -0.5)
    const motor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75, 0.75, 0.3, 48),
      new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.6, roughness: 0.5 }),
    )
    motor.position.y = baseY + 0.2
    this.stack.add(chassis, motor)

    // Platters with their track/sector lines, spacers, spindle, clamp.
    const platterMat = new THREE.MeshStandardMaterial({
      color: COLORS.platter,
      metalness: 0.92,
      roughness: 0.26,
    })
    const shape = new THREE.Shape()
    shape.absarc(0, 0, GEOM.outerR, 0, TAU, false)
    const hole = new THREE.Path()
    hole.absarc(0, 0, SPINDLE_R, 0, TAU, true)
    shape.holes.push(hole)
    const platterGeo = new THREE.ExtrudeGeometry(shape, {
      depth: THICK,
      bevelEnabled: false,
      curveSegments: 120,
    })
    platterGeo.rotateX(-Math.PI / 2)
    platterGeo.translate(0, -THICK / 2, 0)

    const lineMat = new THREE.LineBasicMaterial({
      color: COLORS.lines,
      transparent: true,
      opacity: 0.55,
    })
    const indexMat = new THREE.LineBasicMaterial({ color: COLORS.index })

    for (let p = 0; p < n; p++) {
      const mesh = new THREE.Mesh(platterGeo, platterMat)
      mesh.position.y = this.platterY(p)
      mesh.userData.platter = p
      this.platters.add(mesh)
      this.platterMeshes.push(mesh)
      for (const s of [2 * p, 2 * p + 1]) {
        const y = this.surfaceY(s) + this.sideSign(s) * 0.0015
        this.platters.add(new THREE.LineSegments(this.surfaceLines(y), lineMat))
        const idx = new THREE.BufferGeometry().setFromPoints([
          polar(GEOM.dataOuter, 0, y),
          polar(GEOM.outerR, 0, y),
        ])
        this.platters.add(new THREE.LineSegments(idx, indexMat))
      }
    }

    const spacerMat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      metalness: 0.8,
      roughness: 0.35,
    })
    for (let p = 0; p < n - 1; p++) {
      const h = this.gap() - THICK
      const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, h, 48), spacerMat)
      sp.position.y = (this.platterY(p) + this.platterY(p + 1)) / 2
      this.platters.add(sp)
    }
    const spindleH = top - baseY + 0.12
    const spindle = new THREE.Mesh(
      new THREE.CylinderGeometry(SPINDLE_R, SPINDLE_R, spindleH, 48),
      new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.85, roughness: 0.3 }),
    )
    spindle.position.y = baseY + spindleH / 2
    const clamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.62, 0.05, 48),
      new THREE.MeshStandardMaterial({ color: 0xd1d5db, metalness: 0.9, roughness: 0.2 }),
    )
    clamp.position.y = top + 0.03
    const marker = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.02, 0.07),
      new THREE.MeshStandardMaterial({ color: COLORS.index }),
    )
    marker.position.set(0.3, top + 0.065, 0)
    this.platters.add(spindle, clamp, marker)

    // Actuator: pivot post, voice-coil block, one arm + head per surface.
    const actMat = new THREE.MeshStandardMaterial({
      color: 0x5b6573,
      metalness: 0.7,
      roughness: 0.4,
    })
    const postH = top - baseY + 0.1
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, postH, 32), actMat)
    post.position.y = baseY + postH / 2
    const coil = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, Math.max(0.2, top - bottom), 0.4),
      new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.5, roughness: 0.5 }),
    )
    coil.position.set(-0.45, (top + bottom) / 2, 0)
    this.arm.add(post, coil)

    const armShape = new THREE.Shape()
    armShape.moveTo(0, -0.13)
    armShape.lineTo(ARM_L - 0.05, -0.03)
    armShape.lineTo(ARM_L - 0.05, 0.03)
    armShape.lineTo(0, 0.13)
    armShape.closePath()
    const armGeo = new THREE.ExtrudeGeometry(armShape, { depth: 0.014, bevelEnabled: false })
    armGeo.rotateX(-Math.PI / 2)
    armGeo.translate(0, -0.007, 0)
    const sliderGeo = new THREE.BoxGeometry(0.17, 0.028, 0.11)

    for (let s = 0; s < surfaces(this.cfg); s++) {
      const sign = this.sideSign(s)
      const armMesh = new THREE.Mesh(armGeo, actMat)
      armMesh.position.y = this.surfaceY(s) + sign * ARM_OFFSET
      const hm = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.3, roughness: 0.5 })
      this.headMats.push(hm)
      const slider = new THREE.Mesh(sliderGeo, hm)
      slider.position.set(ARM_L, this.surfaceY(s) + sign * HEAD_FLY, 0)
      this.arm.add(armMesh, slider)
      if (s === 0) {
        const l = this.label('Head 0 (surface 0)', 'head')
        l.position.set(ARM_L, this.surfaceY(0) + 0.12, 0)
        this.arm.add(l)
        const la = this.label('Actuator arm')
        la.position.set(ARM_L * 0.45, this.surfaceY(0) + ARM_OFFSET + 0.08, 0)
        this.arm.add(la)
      }
    }

    // Load/unload ramp just past the platter edge.
    const rampPos = PIVOT.clone().add(polar(ARM_L, armAngle(GEOM.parkR)))
    const ramp = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, top - bottom + 0.2, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.8 }),
    )
    ramp.position.set(rampPos.x * 1.04, (top + bottom) / 2, rampPos.z * 1.04)
    ramp.rotation.y = angleOf(rampPos)
    this.stack.add(ramp)
    const lr = this.label('Park position', 'muted')
    lr.position.set(rampPos.x * 1.12, bottom - 0.2, rampPos.z * 1.12)
    this.stack.add(lr)

    const ls = this.label('Spindle')
    ls.position.set(0, top + 0.28, 0)
    const lp = this.label('Platter 0')
    lp.position.copy(polar(GEOM.outerR + 0.15, 2.4, this.platterY(0)))
    this.stack.add(ls, lp)

    this.buildHighlights()
  }

  /** Track circles and sector boundaries for one surface, as line segments. */
  private surfaceLines(y: number): THREE.BufferGeometry {
    const pts: number[] = []
    const seg = 160
    const push = (a: THREE.Vector3, b: THREE.Vector3) => pts.push(a.x, a.y, a.z, b.x, b.y, b.z)
    const radii = new Set<number>()
    for (let t = 0; t < this.cfg.tracks; t++) {
      const [r0, r1] = trackBounds(t, this.cfg)
      radii.add(+r0.toFixed(6)).add(+r1.toFixed(6))
      const ns = sectorsOnTrack(t, this.cfg)
      for (let k = 0; k < ns; k++) {
        const a = (k / ns) * TAU
        push(polar(r0, a, y), polar(r1, a, y))
      }
    }
    for (const r of radii)
      for (let i = 0; i < seg; i++)
        push(polar(r, (i / seg) * TAU, y), polar(r, ((i + 1) / seg) * TAU, y))
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    return g
  }

  /** A flat annular segment lying on a surface (in the platter frame). */
  private ringSeg(
    r0: number,
    r1: number,
    a0: number,
    len: number,
    s: number,
    color: number,
    opacity = 0.8,
  ) {
    const g = new THREE.RingGeometry(r0, r1, Math.max(8, Math.ceil((len / TAU) * 160)), 1, a0, len)
    g.rotateX(-Math.PI / 2)
    const m = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    )
    m.position.y = this.surfaceY(s) + this.sideSign(s) * 0.004
    return m
  }

  private clampSel(sel: Selection): Selection {
    const surface = Math.min(Math.max(0, sel.surface), surfaces(this.cfg) - 1)
    const track = Math.min(Math.max(0, sel.track), this.cfg.tracks - 1)
    const sector = Math.min(Math.max(0, sel.sector), sectorsOnTrack(track, this.cfg) - 1)
    return { surface, track, sector }
  }

  private buildHighlights() {
    for (const l of this.labels.filter((l) => l.userData.dynamic)) {
      l.removeFromParent()
      l.element.remove()
    }
    this.labels = this.labels.filter((l) => !l.userData.dynamic)
    this.clear(this.hl)
    this.clear(this.hlStatic)

    const { surface, track, sector } = this.sel
    const cfg = this.cfg
    const [r0, r1] = trackBounds(track, cfg)
    const ns = sectorsOnTrack(track, cfg)
    const d = TAU / ns
    const dyn = (text: string, pos: THREE.Vector3, parent: THREE.Object3D, cls = '') => {
      const l = this.label(text, cls)
      l.userData.dynamic = true
      l.position.copy(pos)
      parent.add(l)
    }
    const labelY = this.surfaceY(surface) + this.sideSign(surface) * 0.1

    this.headMats.forEach((m, i) => {
      const active = i === surface && this.mode !== 'cylinder'
      m.color.setHex(active ? COLORS.head : 0x1f2937)
      m.emissive.setHex(active ? COLORS.head : 0x000000)
      m.emissiveIntensity = active ? 0.6 : 0
    })

    switch (this.mode) {
      case 'surface':
        this.hl.add(
          this.ringSeg(GEOM.dataInner, GEOM.dataOuter, 0, TAU, surface, COLORS.surface, 0.45),
        )
        dyn(
          `Surface ${surface} — ${surface % 2 ? 'bottom' : 'top'} of platter ${Math.floor(surface / 2)}`,
          polar(GEOM.outerR, 1.2, labelY),
          this.hlStatic,
          'hl',
        )
        break
      case 'track':
        this.hl.add(this.ringSeg(r0, r1, 0, TAU, surface, COLORS.track, 0.85))
        dyn(`Track ${track} on surface ${surface}`, polar(r1, 1.6, labelY), this.hlStatic, 'hl')
        break
      case 'cylinder': {
        for (let s = 0; s < surfaces(cfg); s++)
          this.hl.add(this.ringSeg(r0, r1, 0, TAU, s, COLORS.cylinder, 0.8))
        const yTop = this.surfaceY(0)
        const yBot = this.surfaceY(surfaces(cfg) - 1)
        const shell = new THREE.Mesh(
          new THREE.CylinderGeometry((r0 + r1) / 2, (r0 + r1) / 2, yTop - yBot, 120, 1, true),
          new THREE.MeshBasicMaterial({
            color: COLORS.cylinder,
            transparent: true,
            opacity: 0.16,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        )
        shell.position.y = (yTop + yBot) / 2
        this.hlStatic.add(shell)
        dyn(
          `Cylinder ${track}: track ${track} on all ${surfaces(cfg)} surfaces`,
          polar(r1, 1.6, yTop + 0.18),
          this.hlStatic,
          'hl',
        )
        break
      }
      case 'sector':
      case 'block': {
        this.hl.add(this.ringSeg(r0, r1, 0, TAU, surface, COLORS.track, 0.25))
        if (this.mode === 'sector') {
          this.hl.add(this.ringSeg(r0, r1, sector * d, d, surface, COLORS.sector, 0.95))
        } else {
          const b = blockOf(this.sel, cfg)
          for (let k = b.first; k <= b.last; k++)
            this.hl.add(
              this.ringSeg(
                r0,
                r1,
                k * d + d * 0.03,
                d * 0.94,
                surface,
                k % 2 ? COLORS.block : 0xf87171,
                0.95,
              ),
            )
        }
        // Sector numbers around the selected track rotate with the platter.
        if (ns <= 40)
          for (let k = 0; k < ns; k++)
            dyn(String(k), polar(r1 + 0.09, (k + 0.5) * d, labelY), this.hl, 'num')
        break
      }
    }
  }

  // ---- operations ------------------------------------------------------------

  private isParked() {
    return this.headR > GEOM.dataOuter + 0.05
  }

  private isReady() {
    return this.motorOn && this.spin >= 1 && !this.op && !this.isParked()
  }

  private cancelOp() {
    this.op = null
    this.clear(this.opGroup)
  }

  private startOp(kind: Op['kind'], r1: number, dur: number): Op {
    const op: Op = {
      kind,
      phase: kind === 'park' ? 'park' : kind === 'load' ? 'load' : 'seek',
      elapsed: 0,
      dur,
      r0: this.headR,
      r1,
      fromTrack: trackAtRadius(this.headR, this.cfg) ?? -1,
      result: { seekMs: 0, rotationMs: 0, transferMs: 0 },
    }
    this.op = op
    return op
  }

  private startSeek(kind: 'seek' | 'read', target: Selection) {
    const from = trackAtRadius(this.headR, this.cfg) ?? 0
    const dur = seekMs(Math.abs(target.track - from), this.cfg)
    const op = this.startOp(kind, trackMid(target.track, this.cfg), dur)
    op.target = { ...target }
    op.result.seekMs = dur
    if (kind === 'read') {
      this.clear(this.opGroup)
      const b = blockOf(target, this.cfg)
      const [r0, r1] = trackBounds(target.track, this.cfg)
      const d = TAU / sectorsOnTrack(target.track, this.cfg)
      const seg = this.ringSeg(
        r0,
        r1,
        b.first * d,
        d * this.cfg.sectorsPerBlock,
        target.surface,
        COLORS.block,
        0.5,
      )
      seg.position.y += this.sideSign(target.surface) * 0.002
      this.opGroup.add(seg)
    }
  }

  private omega() {
    return (TAU / periodMs(this.cfg.rpm)) * this.spin // rad per disk-ms
  }

  private step(dt: number) {
    const op = this.op
    if (!op) return
    op.elapsed += dt
    const f = Math.min(1, op.dur > 0 ? op.elapsed / op.dur : 1)

    if (op.phase === 'seek' || op.phase === 'load' || op.phase === 'park') {
      this.headR = op.r0 + (op.r1 - op.r0) * smooth(f)
      if (f < 1) return
      this.headR = op.r1
      if (op.kind !== 'read' || !op.target) {
        this.finish(op)
        return
      }
      // Rotational delay: wait until the block's first sector reaches the head.
      const t = op.target
      const d = TAU / sectorsOnTrack(t.track, this.cfg)
      const under = mod(headWorldAngle(this.headR) - this.theta, TAU)
      const wait = mod(blockOf(t, this.cfg).first * d - under, TAU) / this.omega()
      op.phase = 'rotate'
      op.elapsed = 0
      op.dur = wait
      op.result.rotationMs = wait
    } else if (op.phase === 'rotate') {
      if (f < 1) return
      op.phase = 'transfer'
      op.elapsed = 0
      op.dur = transferMs(op.target?.track ?? 0, this.cfg.sectorsPerBlock, this.cfg)
      op.result.transferMs = op.dur
      const m = this.opGroup.children[0]
      if (m instanceof THREE.Mesh && m.material instanceof THREE.MeshBasicMaterial) {
        m.material.opacity = 1
      }
    } else if (op.phase === 'transfer') {
      if (f < 1) return
      const m = this.opGroup.children[0]
      if (m instanceof THREE.Mesh && m.material instanceof THREE.MeshBasicMaterial) {
        m.material.color.setHex(COLORS.ok)
      }
      this.doneFlash = 1500
      this.finish(op)
    }
  }

  private finish(op: Op) {
    this.op = null
    if ((op.kind === 'seek' || op.kind === 'read') && op.target)
      this.cb.onOpDone({ kind: op.kind, target: op.target, fromTrack: op.fromTrack, ...op.result })
    this.emitStatus(true)
  }

  // ---- frame loop ------------------------------------------------------------

  private loop = () => {
    if (!this.visible) {
      this.raf = 0
      return
    }
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    const realMs = Math.min(now - this.lastFrame, 100)
    this.lastFrame = now
    const dt = realMs / this.slowmo

    // Motor ramps in real time so spin-up is visible at any slow-motion factor.
    const ds = realMs / SPIN_UP_REAL_MS
    if (this.motorOn) {
      this.spin = Math.min(1, this.spin + ds)
      if (this.spin >= 1 && this.isParked() && !this.op)
        this.startOp('load', trackMid(0, this.cfg), LOAD_MS)
    } else if (!this.op) {
      this.spin = Math.max(0, this.spin - ds)
    }

    this.theta -= this.omega() * dt // clockwise seen from above
    this.platters.rotation.y = this.theta
    this.step(dt)
    this.arm.rotation.y = armAngle(this.headR)

    if (this.doneFlash > 0) {
      this.doneFlash -= realMs
      if (this.doneFlash <= 0) this.clear(this.opGroup)
    }

    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.labelRenderer.render(this.scene, this.camera)
    this.emitStatus(false)
  }

  private emitStatus(force: boolean) {
    const now = performance.now()
    if (!force && now - this.lastStatus < 100) return
    this.lastStatus = now
    const parked = this.isParked()
    const headTrack = parked ? null : trackAtRadius(this.headR, this.cfg)
    let sectorUnderHead: number | null = null
    if (headTrack !== null && this.spin > 0)
      sectorUnderHead = sectorAtAngle(headWorldAngle(this.headR) - this.theta, headTrack, this.cfg)
    this.cb.onStatus({
      motor: this.motorOn
        ? this.spin < 1
          ? 'spinning-up'
          : 'on'
        : this.spin > 0
          ? 'spinning-down'
          : 'off',
      rpmNow: Math.round(this.cfg.rpm * this.spin),
      phase: this.op?.phase ?? 'idle',
      parked,
      headTrack,
      sectorUnderHead,
      ready: this.isReady(),
    })
  }

  private resize() {
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.labelRenderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  // ---- picking ---------------------------------------------------------------

  private pick(e: PointerEvent): HoverInfo | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = this.raycaster.intersectObjects(this.platterMeshes, false)[0]
    if (!hit) return null
    const local = this.platters.worldToLocal(hit.point.clone())
    const p = hit.object.userData.platter as number
    const surface = 2 * p + (local.y >= this.platterY(p) ? 0 : 1)
    const r = Math.hypot(local.x, local.z)
    const track = trackAtRadius(r, this.cfg)
    if (track === null) return null
    const sector = sectorAtAngle(angleOf(local), track, this.cfg)
    return { surface, track, sector, x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  private onPointerMove = (e: PointerEvent) => {
    if (e.buttons) return
    this.cb.onHover(this.pick(e))
  }

  private onPointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY }
  }

  private onPointerUp = (e: PointerEvent) => {
    if (!this.down) return
    const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y)
    this.down = null
    if (moved > 4) return
    const h = this.pick(e)
    if (h) this.cb.onPick({ surface: h.surface, track: h.track, sector: h.sector })
  }

  private onPointerLeave = () => this.cb.onHover(null)
}
