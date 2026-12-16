// The chip and its magnified window.  Real mask rectangles only.
import { DIE, FIELD, HOST } from '../layout/cells'
import type { Rect } from '../layout/cells'
import type { MotherModel } from '../layout/mother'
import type { PatchResult } from '../layout/patch'
import { LANDING } from '../layout/patch'
import type { Pt } from '../model/schema'
import { C, scaleBar, tag } from './view'
import type { Camera } from './view'

type G = CanvasRenderingContext2D

export interface DieLook {
  selected: string | null
  hover: string | null
  // Accepted pin cuts, four numbers each.
  holes: Int32Array | null
  before: MotherModel | null
  wires: PatchResult | null
  ghost: PatchResult | null
  // What sits between the two landings without a routed patch.
  device: string
  labels: boolean
  // How far the selected part is raised, in pixels.
  lift: number
}

function fillRects(
  g: G, cam: Camera, l: readonly { r: Rect }[], color: string
): void {
  g.fillStyle = color
  g.beginPath()
  for (const { r } of l) {
    const a = cam.screen([r[0], r[3]])
    const b = cam.screen([r[2], r[1]])
    if (b[0] < 0 || a[0] > cam.w || b[1] < 0 || a[1] > cam.h) {
      continue
    }
    g.rect(a[0], a[1], b[0] - a[0], b[1] - a[1])
  }
  g.fill()
}

function drawHoles(g: G, cam: Camera, h: Int32Array): void {
  const a = cam.world([0, cam.h])
  const b = cam.world([cam.w, 0])
  const pick: number[] = []
  for (let i = 0; i < h.length; i += 4) {
    if ((h[i + 2] as number) > a[0] && (h[i] as number) < b[0] &&
      (h[i + 3] as number) > a[1] && (h[i + 1] as number) < b[1]) {
      pick.push(i)
    }
  }
  // Far out a regular sample stands for the whole band.
  const step = Math.max(1, Math.ceil(pick.length / 9000))
  g.fillStyle = step > 1 ? 'rgba(96,78,140,0.35)' : '#8A7BB0'
  g.beginPath()
  for (let j = 0; j < pick.length; j += step) {
    const i = pick[j] as number
    const p = cam.screen([h[i] as number, h[i + 3] as number])
    const w = Math.max(1, ((h[i + 2] as number) -
      (h[i] as number)) * cam.k)
    g.rect(p[0], p[1], w, w)
  }
  g.fill()
}

export function polyline(
  g: G, cam: Camera, p: readonly (readonly [number, number])[]
): void {
  g.beginPath()
  for (const [i, q] of p.entries()) {
    const s = cam.screen(q)
    if (i) g.lineTo(s[0], s[1])
    else g.moveTo(s[0], s[1])
  }
}

function pencil(g: G, cam: Camera, m: MotherModel): void {
  g.save()
  g.strokeStyle = 'rgba(22,42,50,0.55)'
  g.lineWidth = 1.5
  g.setLineDash([5, 4])
  for (const r of m.rows) {
    polyline(g, cam, r.path.map(q =>
      [q[0] + r.dx, q[1] + r.y]))
    g.stroke()
  }
  g.restore()
}

// Wire metal in die coordinates.
export function drawWires(
  g: G, cam: Camera, r: PatchResult, host: readonly [number, number],
  color: string, dashed = false
): void {
  g.save()
  if (dashed) g.setLineDash([6, 4])
  for (const w of r.wires) {
    for (const s of w.shapes) {
      polyline(g, cam, s.map(p => [p[0] + host[0], p[1] + host[1]]))
      g.closePath()
      g.fillStyle = color
      if (dashed) {
        g.strokeStyle = color
        g.lineWidth = 1.5
        g.stroke()
      } else g.fill()
    }
  }
  g.restore()
}

function unbuilt(
  g: G, cam: Camera, m: MotherModel, name: string
): void {
  const at = (x: number, y: number): Pt =>
    cam.screen([m.host[0] + x, m.host[1] + y])
  const a = at(LANDING.T[0] + 12000, 0)
  const b = at(LANDING.B[0] - 12000, 0)
  if (b[0] - a[0] < 24) return
  const c = at(0, 0)
  g.save()
  g.strokeStyle = C.amber
  g.lineWidth = 2
  g.setLineDash([6, 5])
  g.beginPath()
  g.moveTo(a[0], a[1])
  g.lineTo(b[0], b[1])
  g.stroke()
  g.setLineDash([])
  const s = Math.min(10, (b[0] - a[0]) / 10)
  g.beginPath()
  g.moveTo(c[0] - s, c[1] - s)
  g.lineTo(c[0] + s, c[1] + s)
  g.moveTo(c[0] + s, c[1] - s)
  g.lineTo(c[0] - s, c[1] + s)
  g.stroke()
  g.restore()
  if (b[0] - a[0] > 150) {
    tag(g, name + ', not built yet', c[0], c[1] + 26, C.amber)
  }
}

export function drawDie(
  g: G, cam: Camera, m: MotherModel, o: DieLook
): void {
  const a = cam.screen([0, DIE])
  const s = DIE * cam.k
  g.save()
  g.shadowColor = 'rgba(16,39,47,0.18)'
  g.shadowBlur = 16
  g.shadowOffsetY = 4
  g.fillStyle = C.slot
  g.fillRect(a[0], a[1], s, s)
  g.restore()
  fillRects(g, cam, [{ r: FIELD }], C.metal)
  fillRects(g, cam, m.clear, C.slot)
  fillRects(g, cam, m.cuts, C.slot)
  if (o.holes) drawHoles(g, cam, o.holes)
  const on = o.selected
  const near = o.hover
  fillRects(g, cam, m.hot.filter(q => q.part !== on &&
    q.part !== near), C.hot)
  fillRects(g, cam, m.hot.filter(q => q.part === near &&
    q.part !== on), '#7FA3C4')
  g.save()
  g.translate(0, -o.lift)
  if (o.lift) {
    g.shadowColor = 'rgba(16,39,47,0.35)'
    g.shadowBlur = 6
    g.shadowOffsetY = 3
  }
  fillRects(g, cam, m.hot.filter(q => q.part === on), C.blue)
  g.restore()
  fillRects(g, cam, m.marks, C.hot)
  if (o.before) pencil(g, cam, o.before)
  if (o.ghost) drawWires(g, cam, o.ghost, m.host,
    'rgba(22,42,50,0.28)')
  if (o.wires) drawWires(g, cam, o.wires, m.host, C.blue)
  else if (o.device) unbuilt(g, cam, m, o.device)
  if (on || near) {
    for (const [id, strong] of [[near, false], [on, true]] as
      const) {
      const p = m.parts.find(q => q.id === id)
      if (!p) continue
      const c = cam.screen([p.box[0], p.box[3]])
      const d = cam.screen([p.box[2], p.box[1]])
      const pad = strong ? 6 : 4
      g.strokeStyle = strong ? C.blue : '#7FA3C4'
      g.lineWidth = strong ? 2 : 1.5
      g.beginPath()
      g.roundRect(c[0] - pad, c[1] - pad, d[0] - c[0] + 2 * pad,
        d[1] - c[1] + 2 * pad, 6)
      g.stroke()
    }
  }
  if (o.labels) {
    for (const r of m.rows) {
      const y = r.y - 130000
      const p = cam.screen([420000 + r.dx, y])
      tag(g, r.id === 'DUT' ? 'Device line' : 'Spectator line',
        p[0], p[1] + 8, C.soft)
    }
    const q = cam.screen([m.coupon[0], m.coupon[1] + 390000])
    tag(g, 'DC coupon', q[0], q[1], C.soft)
  }
}

// Magnified hosting window inside the same canvas.
export function drawLens(
  g: G, at: Pt, size: number, m: MotherModel, o: DieLook,
  Cam: new (up: 1 | -1) => Camera
): void {
  const cam = new Cam(-1)
  cam.w = size
  cam.h = size
  cam.x = HOST[0] + m.spec.placement.dut[0]
  cam.y = m.host[1]
  cam.k = size / 230000
  g.save()
  g.shadowColor = 'rgba(16,39,47,0.25)'
  g.shadowBlur = 20
  g.shadowOffsetY = 6
  g.fillStyle = C.white
  g.beginPath()
  g.roundRect(at[0], at[1], size, size, 18)
  g.fill()
  g.restore()
  g.save()
  g.beginPath()
  g.roundRect(at[0] + 4, at[1] + 4, size - 8, size - 8, 14)
  g.clip()
  g.translate(at[0], at[1])
  drawDie(g, cam, m, { ...o, labels: false, before: null })
  scaleBar(g, 18, size - 18, 1 / cam.k)
  g.restore()
}

// Part under a screen point, smallest first.
export function pickPart(
  m: MotherModel, cam: Camera, s: Pt, reach: number
): string | null {
  let best: string | null = null
  let area = Infinity
  for (const p of m.parts) {
    const a = cam.screen([p.box[0], p.box[3]])
    const b = cam.screen([p.box[2], p.box[1]])
    if (s[0] < a[0] - reach || s[0] > b[0] + reach ||
      s[1] < a[1] - reach || s[1] > b[1] + reach) continue
    const n = (b[0] - a[0] + 1) * (b[1] - a[1] + 1)
    if (n < area) {
      best = p.id
      area = n
    }
  }
  return best
}
