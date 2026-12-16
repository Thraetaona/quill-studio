// Stock cells of the first mask in nm.  Chapter 3 coordinates.
import { nm, snap } from '../model/units'

export type Rect = readonly [number, number, number, number]

export interface Shape {
  r: Rect
  net: string
  part: string
}

export const DIE = 5000000
export const FIELD: Rect = [80000, 80000, 4920000, 4920000]
export const Y_DUT = 1250000
export const Y_WIT = 3750000
export const HOST: readonly [number, number] = [2580000, Y_DUT]
export const COUPON: readonly [number, number] = [4050000, 2500000]
// Electrical far end of both lines.
export const X_END = 2510000

export interface Coupler {
  id: string
  label: string
  fingers: number
  gap_nm: number
  Cc_F: number
  // Open-end electrical datum of the resonator.
  x0_nm: number
  width_nm: number
  source: string
}

const FF = [3.98, 11.3, 18.0, 26.4, 35.4, 42.9, 48.6, 56.4]
const GAPS: readonly [number, number][] = [
  [10, 0.44], [20, 0.38], [30, 0.32], [50, 0.24]
]

export const COUPLERS: readonly Coupler[] = [
  ...FF.map((c, i): Coupler => ({
    id: 'F' + (i + 1), label: (i + 1) + '+' + (i + 1) + ' fingers',
    fingers: i + 1, gap_nm: 0, Cc_F: c * 1e-15, x0_nm: 913300,
    width_nm: nm((4 * (i + 1) - 1) * 3.3), source: 'GO'
  })),
  ...GAPS.map(([g, c]): Coupler => ({
    id: 'B' + g, label: g + ' \u00b5m gap', fingers: 0,
    gap_nm: nm(g), Cc_F: c * 1e-15, x0_nm: nm(850 + g / 2),
    width_nm: 0, source: 'GO'
  }))
]

export function coupler(id: string): Coupler {
  const c = COUPLERS.find(x => x.id === id)
  if (!c) throw Error('Unknown coupler ' + id)
  return c
}

export function rect(
  cx: number, cy: number, w: number, h: number
): Rect {
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]
}

export function grow(r: Rect, d: number, e = d): Rect {
  return [r[0] - d, r[1] - e, r[2] + d, r[3] + e]
}

export function shift(r: Rect, dx: number, dy: number): Rect {
  return [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
}

export function cross(
  cx: number, cy: number, span: number, arm: number
): Rect[] {
  return [rect(cx, cy, span, arm), rect(cx, cy, arm, span)]
}

// Coarse crosses, then the asymmetric key by the NW cross.
export const COARSE: readonly (readonly [number, number])[] = [
  [200000, 200000], [4800000, 200000], [4800000, 4800000],
  [200000, 4800000]
]

export function coarseCuts(): Shape[] {
  const out: Shape[] = []
  for (const [x, y] of COARSE) {
    for (const r of cross(x, y, 100000, 10000)) {
      out.push({ r, net: 'CUT', part: 'crosses' })
    }
  }
  out.push({
    r: rect(268000, 4800000, 15000, 15000), net: 'CUT',
    part: 'crosses'
  })
  return out
}

// Fine marks about a window center, nm offsets.
export const FIDUCIALS: readonly (readonly [number, number])[] = [
  [-80000, 80000], [80000, 80000], [80000, -80000],
  [-80000, -80000]
]
export const KEY: readonly [number, number] = [-61000, 80000]
export const CHECKS: readonly (readonly [number, number])[] = [
  [0, 80000], [-45000, -80000]
]

export function fineMarks(ox: number, oy: number): Shape[] {
  const out: Shape[] = []
  const add = (r: Rect, net: string): void => {
    out.push({ r, net, part: 'marks' })
  }
  for (const [i, [x, y]] of FIDUCIALS.entries()) {
    for (const r of cross(ox + x, oy + y, 20000, 3000)) {
      add(r, 'MARK' + i)
    }
  }
  // An odd 5 um key is centered on the 0.1 um grid.
  add(rect(ox + KEY[0], oy + KEY[1], 5000, 5000), 'KEY')
  for (const [i, [x, y]] of CHECKS.entries()) {
    add(rect(ox + x, oy + y, 6000, 6000), 'CHECK' + i)
  }
  return out
}

// Vernier bars.  step 0 gives the mother pitch of 6 um.
export function vernier(
  ox: number, oy: number, side: 1 | -1, step: number
): Rect[] {
  const out: Rect[] = []
  for (let j = -5; j <= 5; j++) {
    const h = j === 0 ? 14000 : 10000
    const x = (6000 + step) * j
    const a = rect(x, side * 7000, 2000, h)
    out.push(shift(a, ox, oy + 153000))
    // Quarter turn counterclockwise, (x, y) to (-y, x).
    out.push(shift([-a[3], a[0], -a[1], a[2]], ox + 153000, oy))
  }
  return out
}

export function vernierBoxes(ox: number, oy: number): Rect[] {
  return [
    rect(ox, oy + 153000, 90000, 38000),
    rect(ox + 153000, oy, 38000, 90000)
  ]
}

export interface Cell {
  left: Rect[]
  right: Rect[]
  clear: Rect
}

// Coupling cell about y = 0.
export function couplingCell(
  c: Coupler, W: number, S: number
): Cell {
  const h = W / 2
  const pad = Math.max(S, 10000)
  if (c.fingers === 0) {
    const g = c.gap_nm / 2
    return {
      left: [[790000, -h, 850000 - g, h]],
      right: [[850000 + g, -h, 913300, h]],
      clear: grow([790000, -h, 913300, h], pad)
    }
  }
  const n = 2 * c.fingers
  const left: Rect[] = []
  const right: Rect[] = []
  let lo = 0
  let hi = 0
  for (let j = 0; j < n; j++) {
    const y = (2 * j - n + 1) * 3300 + 50
    const a = y - 1650
    const b = y + 1650
    if (j % 2 === 0) left.push([800000, a, 900000, b])
    else right.push([803300, a, 903300, b])
    lo = Math.min(lo, a)
    hi = Math.max(hi, b)
  }
  // Round the bus outward to contain the shifted finger set.
  const up = Math.max(h, Math.ceil(Math.max(hi, -lo) / 100) * 100)
  left.push([790000, -up, 800000, up])
  right.push([903300, -up, 913300, up])
  return { left, right, clear: grow([790000, -up, 913300, up], pad) }
}

export interface Launch { hot: Rect[]; clear: Rect[] }

// Launch pad, 20-step taper and lead about y = 0.  Each slot also
// clears the wider metal of the step before it, so a narrow slot
// cannot short the taper to ground.
export function launch(
  W: number, S: number, grid: number, space: number
): Launch {
  const hot: Rect[] = [[120000, -80000, 320000, 80000]]
  const clear: Rect[] = [[40000, -160000, 320000, 160000]]
  let before = 80000
  for (let j = 1; j <= 20; j++) {
    const w = 160000 + (W - 160000) * j / 20
    const s = 80000 + (S - 80000) * j / 20
    const h = snap(w / 2, grid)
    const e = Math.max(snap(w / 2 + s, grid), before + space)
    before = h
    const x = 320000 + 20000 * (j - 1)
    hot.push([x, -h, x + 20000, h])
    clear.push([x, -e, x + 20000, e])
  }
  const h = W / 2
  hot.push([720000, -h, 790000, h])
  clear.push([720000, -h - S, 790000, h + S])
  return { hot, clear }
}

export const TOOTH_MIN = 60000
export const TOOTH_MAX = 850000
export const TEETH = 5

// Nearly equal heights summing to E, or null if none fits.
export function teeth(E: number, grid: number): number[] | null {
  if (E === 0) return []
  for (let m = TEETH; m >= 1; m--) {
    if (E / m < TOOTH_MIN || E / m > TOOTH_MAX) continue
    const ticks = Math.round(E / grid)
    const each = Math.floor(ticks / m)
    const rest = ticks - each * m
    return Array.from({ length: m },
      (_, i) => (each + (i < rest ? 1 : 0)) * grid)
  }
  return null
}

export interface Meander {
  l_nm: number
  heights: number[]
  // Requested minus realized length.
  miss_nm: number
}

// Closest legal centerline length between x0 and the far end.
export function meander(
  want: number, x0: number, grid: number
): Meander {
  const base = X_END - x0
  const E = (want - base) / 2
  const picks = [0, TOOTH_MIN, TEETH * TOOTH_MAX]
  if (E > TOOTH_MIN && E < TEETH * TOOTH_MAX) {
    picks.push(Math.floor(E / grid) * grid,
      Math.ceil(E / grid) * grid)
  }
  let best: Meander | null = null
  for (const e of picks) {
    const h = teeth(e, grid)
    if (!h) continue
    const l = base + 2 * e
    const miss = want - l
    if (!best || Math.abs(miss) < Math.abs(best.miss_nm)) {
      best = { l_nm: l, heights: h, miss_nm: miss }
    }
  }
  return best as Meander
}

// Centerline vertices about y = 0.
export function centerline(
  x0: number, heights: readonly number[]
): [number, number][] {
  const p: [number, number][] = [[x0, 0]]
  for (const [j, h] of heights.entries()) {
    const x = 1080000 + 260000 * j
    p.push([x, 0], [x, h], [x + 130000, h], [x + 130000, 0])
  }
  p.push([X_END, 0])
  return p
}

// W-wide pieces joined by squares, butt ends.
export function strip(
  p: readonly (readonly [number, number])[], W: number
): Rect[] {
  const h = W / 2
  const out: Rect[] = []
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i] as readonly [number, number]
    const b = p[i + 1] as readonly [number, number]
    const s = i === 0 ? 0 : h
    const e = i + 2 === p.length ? 0 : h
    const r: [number, number, number, number] = [
      Math.min(a[0], b[0]), Math.min(a[1], b[1]),
      Math.max(a[0], b[0]), Math.max(a[1], b[1])
    ]
    if (a[1] === b[1]) {
      const right = b[0] > a[0]
      r[0] -= right ? s : e
      r[2] += right ? e : s
      r[1] -= h
      r[3] += h
    } else {
      const up = b[1] > a[1]
      r[1] -= up ? s : e
      r[3] += up ? e : s
      r[0] -= h
      r[2] += h
    }
    out.push(r)
  }
  return out
}
