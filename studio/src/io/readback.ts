// Geometry checks on bytes that were just read back.  The areas
// come from a vertical x sweep over a y tree.  It shares nothing
// with the slab sweep that built the mask.
import type { Boundary } from './gdsRead'

type Box = readonly [number, number, number, number]

// Axis-aligned box of a ring, or null for any other shape.
export function asBox(ring: Int32Array): Box | null {
  if (ring.length !== 8) return null
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i < 8; i += 2) {
    x0 = Math.min(x0, ring[i] as number)
    x1 = Math.max(x1, ring[i] as number)
    y0 = Math.min(y0, ring[i + 1] as number)
    y1 = Math.max(y1, ring[i + 1] as number)
  }
  for (let i = 0; i < 8; i += 2) {
    const x = ring[i] as number
    const y = ring[i + 1] as number
    const next = (i + 2) % 8
    const level = ring[next + 1] === y
    const plumb = ring[next] === x
    if ((x !== x0 && x !== x1) || (y !== y0 && y !== y1) ||
      level === plumb) return null
  }
  return [x0, y0, x1, y1]
}

export function boxes(polys: readonly Boundary[]): Int32Array {
  const out = new Int32Array(4 * polys.length)
  for (const [i, p] of polys.entries()) {
    const b = asBox(p.ring)
    if (!b) throw Error('Layer ' + p.layer + ' has a slanted edge')
    out.set(b, 4 * i)
  }
  return out
}

// Exact covered area of a set of boxes, in nm^2.
export function coveredArea(...sets: Int32Array[]): number {
  let n = 0
  for (const s of sets) n += s.length / 4
  if (n === 0) return 0
  const r = new Int32Array(4 * n)
  let at = 0
  for (const s of sets) {
    r.set(s, at)
    at += s.length
  }
  const all = new Int32Array(2 * n)
  for (let i = 0; i < n; i++) {
    all[2 * i] = r[4 * i + 1] as number
    all[2 * i + 1] = r[4 * i + 3] as number
  }
  all.sort()
  let m = 0
  for (let i = 0; i < all.length; i++) {
    if (i === 0 || all[i] !== all[i - 1]) all[m++] = all[i] as number
  }
  const ys = all.subarray(0, m)
  const find = (y: number): number => {
    let lo = 0
    let hi = m - 1
    while (lo < hi) {
      const k = lo + hi >> 1
      if ((ys[k] as number) < y) lo = k + 1
      else hi = k
    }
    return lo
  }
  const lo = new Int32Array(n)
  const hi = new Int32Array(n)
  // Event value packs x, start flag and index.
  const ev = new Float64Array(2 * n)
  const span = 2 * n
  for (let i = 0; i < n; i++) {
    lo[i] = find(r[4 * i + 1] as number)
    hi[i] = find(r[4 * i + 3] as number)
    ev[2 * i] = (r[4 * i] as number) * span + 2 * i + 1
    ev[2 * i + 1] = (r[4 * i + 2] as number) * span + 2 * i
  }
  ev.sort()
  const count = new Int32Array(4 * m)
  const len = new Float64Array(4 * m)
  const put = (
    k: number, a: number, b: number, l: number, h: number,
    d: number
  ): void => {
    if (h <= a || b <= l) return
    if (l <= a && b <= h) count[k] = (count[k] as number) + d
    else {
      const c = a + b >> 1
      put(2 * k, a, c, l, h, d)
      put(2 * k + 1, c, b, l, h, d)
    }
    len[k] = (count[k] as number) > 0
      ? (ys[b] as number) - (ys[a] as number)
      : b - a === 1 ? 0
        : (len[2 * k] as number) + (len[2 * k + 1] as number)
  }
  let area = 0
  let x = 0
  for (const e of ev) {
    const nx = Math.floor(e / span)
    const code = e - nx * span
    const i = code >> 1
    area += (len[1] as number) * (nx - x)
    x = nx
    put(1, 0, m - 1, lo[i] as number, hi[i] as number,
      code & 1 ? 1 : -1)
  }
  return area
}

export function sumArea(r: Int32Array): number {
  let a = 0
  for (let i = 0; i < r.length; i += 4) {
    a += ((r[i + 2] as number) - (r[i] as number)) *
      ((r[i + 3] as number) - (r[i + 1] as number))
  }
  return a
}

// Symmetric difference of two box sets.
export function xorArea(a: Int32Array, b: Int32Array): number {
  return 2 * coveredArea(a, b) - coveredArea(a) - coveredArea(b)
}

// Fast repeated point queries over a fixed box set.
export function pointIndex(
  r: Int32Array, cell = 4000
): (x: number, y: number) => boolean {
  const rows = new Map<number, number[]>()
  for (let i = 0; i < r.length; i += 4) {
    const a = Math.floor((r[i + 1] as number) / cell)
    const b = Math.floor(((r[i + 3] as number) - 1) / cell)
    for (let j = a; j <= b; j++) {
      const l = rows.get(j)
      if (l) l.push(i)
      else rows.set(j, [i])
    }
  }
  return (x, y) => {
    for (const i of rows.get(Math.floor(y / cell)) ?? []) {
      if ((r[i] as number) <= x && x < (r[i + 2] as number) &&
        (r[i + 1] as number) <= y && y < (r[i + 3] as number)) {
        return true
      }
    }
    return false
  }
}

const gcd = (a: number, b: number): number => {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y) [x, y] = [y, x % y]
  return x
}

// Net oriented boundary.  Collinear joints split and opposite
// seams cancel, so two tilings of one region agree.
export function edgeSet(
  rings: readonly ArrayLike<number>[]
): Map<string, [number, number][]> {
  const lines = new Map<string, Map<number, number>>()
  for (const r of rings) {
    const n = r.length
    for (let i = 0; i < n; i += 2) {
      const ax = r[i] as number
      const ay = r[i + 1] as number
      const bx = r[(i + 2) % n] as number
      const by = r[(i + 3) % n] as number
      const g = gcd(bx - ax, by - ay)
      let ux = (bx - ax) / g
      let uy = (by - ay) / g
      let w = 1
      if (ux < 0 || (ux === 0 && uy < 0)) {
        ux = -ux
        uy = -uy
        w = -1
      }
      const key = ux + ',' + uy + ',' + (ax * uy - ay * ux)
      let m = lines.get(key)
      if (!m) lines.set(key, m = new Map())
      // Position along the line by the dominant coordinate.
      const s = ux !== 0 ? ax : ay
      const e = ux !== 0 ? bx : by
      m.set(Math.min(s, e), (m.get(Math.min(s, e)) ?? 0) + w)
      m.set(Math.max(s, e), (m.get(Math.max(s, e)) ?? 0) - w)
    }
  }
  const out = new Map<string, [number, number][]>()
  for (const [key, m] of lines) {
    const run: [number, number][] = []
    let w = 0
    for (const t of [...m.keys()].sort((a, b) => a - b)) {
      const d = m.get(t) as number
      if (d === 0) continue
      w += d
      run.push([t, w])
    }
    if (run.length) out.set(key, run)
  }
  return out
}

export function sameEdges(
  a: readonly ArrayLike<number>[], b: readonly ArrayLike<number>[]
): boolean {
  const p = edgeSet(a)
  const q = edgeSet(b)
  if (p.size !== q.size) return false
  for (const [k, v] of p) {
    if (JSON.stringify(v) !== JSON.stringify(q.get(k))) return false
  }
  return true
}

// Boxes clipped to one window.
export function clip(r: Int32Array, w: Box): Int32Array {
  const out: number[] = []
  for (let i = 0; i < r.length; i += 4) {
    const a = Math.max(r[i] as number, w[0])
    const b = Math.max(r[i + 1] as number, w[1])
    const c = Math.min(r[i + 2] as number, w[2])
    const d = Math.min(r[i + 3] as number, w[3])
    if (a < c && b < d) out.push(a, b, c, d)
  }
  return Int32Array.from(out)
}

// The patch carries an outline of every mother mark.  Any shift of
// either file leaves a nonzero difference here.
export function alignmentError(
  mother: readonly Boundary[], patch: readonly Boundary[],
  center: readonly [number, number]
): number {
  const base = boxes(mother.filter(p => p.layer === 1))
  const ref = boxes(patch.filter(p => p.layer === 24))
  if (ref.length === 0) return Infinity
  const [x, y] = center
  // Only the mark rows.  Landings and wires are elsewhere.
  const rows: Box[] = [
    [x - 100000, y + 68000, x + 100000, y + 92000],
    [x - 100000, y - 92000, x - 30000, y - 68000],
    [x + 30000, y - 92000, x + 100000, y - 68000]
  ]
  let sum = 0
  let seen = 0
  for (const w of rows) {
    const r = clip(ref, w)
    seen += coveredArea(r)
    sum += xorArea(clip(base, w), r)
  }
  // Reference shapes outside the mark rows are not compared.
  return sum + (coveredArea(ref) - seen)
}
