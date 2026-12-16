// Small polygon helpers on plain points.  Any unit.
import type { Pt } from '../model/schema'

export function inside(p: readonly Pt[], x: number, y: number):
  boolean {
  let odd = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i] as Pt
    const b = p[j] as Pt
    if ((a[1] > y) !== (b[1] > y) &&
      x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) {
      odd = !odd
    }
  }
  return odd
}

export function pointSegment(
  x: number, y: number, a: Pt, b: Pt
): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l = dx * dx + dy * dy
  const t = l === 0 ? 0 : Math.max(0, Math.min(1,
    ((x - a[0]) * dx + (y - a[1]) * dy) / l))
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)
}

const cross = (a: Pt, b: Pt, c: Pt): number =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

export function segments(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const p = cross(a, b, c)
  const q = cross(a, b, d)
  const r = cross(c, d, a)
  const s = cross(c, d, b)
  if (((p > 0) !== (q > 0)) && ((r > 0) !== (s > 0)) &&
    p !== 0 && q !== 0 && r !== 0 && s !== 0) return 0
  return Math.min(
    pointSegment(a[0], a[1], c, d), pointSegment(b[0], b[1], c, d),
    pointSegment(c[0], c[1], a, b), pointSegment(d[0], d[1], a, b)
  )
}

// Distance from a point to a filled polygon, zero inside.
export function toPolygon(p: readonly Pt[], x: number, y: number):
  number {
  if (inside(p, x, y)) return 0
  let d = Infinity
  for (let i = 0; i < p.length; i++) {
    d = Math.min(d, pointSegment(x, y, p[i] as Pt,
      p[(i + 1) % p.length] as Pt))
  }
  return d
}

export function segmentToPolygon(
  p: readonly Pt[], a: Pt, b: Pt
): number {
  if (inside(p, a[0], a[1]) || inside(p, b[0], b[1])) return 0
  let d = Infinity
  for (let i = 0; i < p.length; i++) {
    d = Math.min(d, segments(a, b, p[i] as Pt,
      p[(i + 1) % p.length] as Pt))
  }
  return d
}

// Depth of a point inside a polygon, negative outside.
export function depth(p: readonly Pt[], x: number, y: number):
  number {
  let d = Infinity
  for (let i = 0; i < p.length; i++) {
    d = Math.min(d, pointSegment(x, y, p[i] as Pt,
      p[(i + 1) % p.length] as Pt))
  }
  return inside(p, x, y) ? d : -d
}

export function area(p: readonly Pt[]): number {
  let s = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i] as Pt
    const b = p[(i + 1) % p.length] as Pt
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

// Part of a inside the convex ring b, given counterclockwise.
export function clipConvex(a: readonly Pt[], b: readonly Pt[]):
  Pt[] {
  let out = [...a]
  for (let i = 0; i < b.length && out.length; i++) {
    const p = b[i] as Pt
    const q = b[(i + 1) % b.length] as Pt
    const next: Pt[] = []
    for (let j = 0; j < out.length; j++) {
      const c = out[j] as Pt
      const d = out[(j + 1) % out.length] as Pt
      const u = cross(p, q, c)
      const v = cross(p, q, d)
      if (u >= 0) next.push(c)
      if ((u > 0 && v < 0) || (u < 0 && v > 0)) {
        const t = u / (u - v)
        next.push([c[0] + t * (d[0] - c[0]),
          c[1] + t * (d[1] - c[1])])
      }
    }
    out = next
  }
  return out
}

// Convex hull, counterclockwise.
export function hull(points: readonly Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (q: Pt[]): Pt[] => {
    const h: Pt[] = []
    for (const x of q) {
      while (h.length > 1 && cross(h[h.length - 2] as Pt,
        h[h.length - 1] as Pt, x) <= 0) h.pop()
      h.push(x)
    }
    h.pop()
    return h
  }
  return [...half(p), ...half(p.reverse())]
}
