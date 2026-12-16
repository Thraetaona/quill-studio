// Photo pixels to chip nm about the window center, with the
// checks that four exact pairs cannot give by themselves.
import { KernelError } from '../kernel/host'
import type { Kernel } from '../kernel/host'
import { register } from '../kernel/physics'
import type { Deck } from '../model/deck'
import type { Pt, Stamp } from '../model/schema'
import { CHECKS, FIDUCIALS, KEY } from './cells'

export type Why =
  | 'marks' | 'order' | 'small' | 'singular' | 'key-missing'
  | 'key' | 'checks-missing' | 'checks'

export const WHY_TEXT: Record<Why, string> = {
  marks: 'Click the four crosses',
  order: 'The crosses are out of order or the photo is mirrored',
  small: 'The crosses are too close together in this photo',
  singular: 'These four clicks do not define a map',
  'key-missing': 'Click the small square key',
  key: 'The key square is not where this orientation puts it',
  'checks-missing': 'Click both check squares',
  checks: 'A check square lands too far from its place'
}

export interface Registered {
  // Null until four usable crosses exist.
  H: Float64Array | null
  Hinv: Float64Array | null
  cond: number
  reasons: Why[]
  key_nm: number | null
  checks_nm: number[]
  // Worst local margin over the routing area, in nm.
  U_nm: number
  trip_px: number
  ok: boolean
}

export function mapPoint(h: ArrayLike<number>, p: Pt): Pt {
  const g = (i: number): number => h[i] as number
  const w = g(6) * p[0] + g(7) * p[1] + g(8)
  return [
    (g(0) * p[0] + g(1) * p[1] + g(2)) / w,
    (g(3) * p[0] + g(4) * p[1] + g(5)) / w
  ]
}

// Image v grows downward, so the chip order turns positive.
function orderly(m: readonly Pt[]): Why | null {
  for (let i = 0; i < 4; i++) {
    const a = m[i] as Pt
    const b = m[(i + 1) % 4] as Pt
    const c = m[(i + 2) % 4] as Pt
    const side = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (side < 30) return 'small'
    const s = (b[0] - a[0]) * (c[1] - b[1]) -
      (b[1] - a[1]) * (c[0] - b[0])
    if (s <= 0) return 'order'
    if (s / Math.hypot(c[0] - a[0], c[1] - a[1]) < 15) {
      return 'small'
    }
  }
  return null
}

// Windows where wires may run, sampled for the worst margin.
const SAMPLE: readonly Pt[] = [-70000, -35000, 0, 35000, 70000]
  .flatMap(x => [-60000, -30000, 0, 30000, 60000]
    .map((y): Pt => [x, y]))

export function registerStamp(
  k: Kernel, s: Stamp, deck: Deck
): Registered {
  const out: Registered = {
    H: null, Hinv: null, cond: 0, reasons: [], key_nm: null,
    checks_nm: [], U_nm: Infinity, trip_px: 0, ok: false
  }
  if (s.marks_px.length !== 4) {
    out.reasons.push('marks')
    return out
  }
  const bad = orderly(s.marks_px)
  if (bad) {
    out.reasons.push(bad)
    return out
  }
  const pairs = s.marks_px.flatMap((p, i) =>
    [p[0], p[1], ...(FIDUCIALS[i] as readonly [number, number])])
  const points: Pt[] = [...s.checks_px]
  if (s.key_px) points.push(s.key_px)
  let worst = 0
  try {
    const first = register(k, pairs, s.marks_px.flat(),
      s.sigma_px, deck.placement_nm)
    out.H = first.H
    out.Hinv = first.Hinv
    out.cond = first.cond
    const all = [
      ...points, ...SAMPLE.map(p => mapPoint(first.Hinv, p))
    ]
    const r = register(k, pairs, all.flat(), s.sigma_px,
      deck.placement_nm)
    for (let i = 0; i < all.length; i++) {
      const at: Pt = [
        r.points[3 * i] as number, r.points[3 * i + 1] as number
      ]
      if (i < s.checks_px.length) {
        const c = CHECKS[i] as readonly [number, number]
        out.checks_nm.push(Math.hypot(at[0] - c[0], at[1] - c[1]))
      } else if (i < points.length) {
        out.key_nm = Math.hypot(at[0] - KEY[0], at[1] - KEY[1])
      } else {
        worst = Math.max(worst, 3 * (r.points[3 * i + 2] as number))
      }
    }
  } catch (e) {
    if (!(e instanceof KernelError)) throw e
    out.H = null
    out.Hinv = null
    out.reasons.push('singular')
    return out
  }
  const H = out.H as Float64Array
  const V = out.Hinv as Float64Array
  for (let i = 0; i < 81; i++) {
    const p: Pt = [(i % 9) / 8 * 160000 - 80000,
      Math.floor(i / 9) / 8 * 160000 - 80000]
    const u = mapPoint(V, p)
    const back = mapPoint(V, mapPoint(H, u))
    out.trip_px = Math.max(out.trip_px,
      Math.hypot(back[0] - u[0], back[1] - u[1]))
  }
  if (!(out.trip_px < 1e-4)) out.reasons.push('singular')
  if (out.key_nm === null) out.reasons.push('key-missing')
  // Half the distance from the key to the nearest cross.
  else if (out.key_nm > 9500) out.reasons.push('key')
  const off = Math.max(0, ...out.checks_nm)
  if (s.checks_px.length !== 2) out.reasons.push('checks-missing')
  else if (off > deck.check_nm) out.reasons.push('checks')
  out.U_nm = worst + off
  out.ok = out.reasons.length === 0
  return out
}
