// Manhattan boolean regions by a slab sweep, plus width, spacing
// and corner extraction.  Flat rows of x0, y0, x1, y1 in nm.
import type { Rect } from './cells'

export interface Layers {
  conductor: readonly Rect[]
  field: readonly Rect[]
  clear: readonly Rect[]
  cut: readonly Rect[]
  mark: readonly Rect[]
}

const OFF = 1000000
// Code bits under each event: class * 2 + start flag.
const CODES = 16

// The printing predicate.
function metal(c: Int32Array): boolean {
  const hot = (c[0] as number) > 0 ||
    ((c[1] as number) > 0 && c[2] === 0)
  return (hot && c[3] === 0) || (c[4] as number) > 0
}

export interface Narrow {
  kind: 'width' | 'space' | 'point'
  at: [number, number]
  size: number
}

export interface Region {
  rects: Int32Array
  area: bigint
  narrow: Narrow[]
  // x, y, quadrant mask of metal.  1 NE, 2 NW, 4 SW, 8 SE.
  corners: Int32Array
}

class Ints {
  a = new Int32Array(4096)
  n = 0

  push(...v: number[]): void {
    if (this.n + v.length > this.a.length) {
      const b = new Int32Array(this.a.length * 2)
      b.set(this.a)
      this.a = b
    }
    for (const x of v) this.a[this.n++] = x
  }

  done(): Int32Array { return this.a.slice(0, this.n) }
}

export interface Limits { line: number; space: number }

const MOST = 64

export function sweep(
  g: Layers, lim: Limits | null = null, wantCorners = false
): Region {
  const lists = [g.conductor, g.field, g.clear, g.cut, g.mark]
  let n = 0
  for (const l of lists) n += l.length
  const box = new Int32Array(5 * n)
  let k = 0
  for (const [c, l] of lists.entries()) {
    for (const r of l) {
      if (r[2] <= r[0] || r[3] <= r[1]) continue
      box.set([r[0] + OFF, r[1], r[2] + OFF, r[3], c], 5 * k++)
    }
  }
  n = k
  const y0 = (i: number): number => box[5 * i + 1] as number
  const y1 = (i: number): number => box[5 * i + 3] as number
  const order = Array.from({ length: n }, (_, i) => i)
    .sort((a, b) => y0(a) - y0(b))
  const ys = new Int32Array(2 * n)
  for (let i = 0; i < n; i++) {
    ys[2 * i] = y0(i)
    ys[2 * i + 1] = y1(i)
  }
  ys.sort()
  const out = new Ints()
  const corners = new Ints()
  const narrow: Narrow[] = []
  let active: number[] = []
  let next = 0
  let open: number[] = []
  let openY: number[] = []
  let area = 0n
  const count = new Int32Array(5)
  let ev = new Int32Array(1024)
  for (let s = 0; s < ys.length; s++) {
    const lo = ys[s] as number
    if (s > 0 && lo === ys[s - 1]) continue
    active = active.filter(i => y1(i) > lo)
    while (next < n && y0(order[next] as number) === lo) {
      active.push(order[next++] as number)
    }
    if (ev.length < 2 * active.length) {
      ev = new Int32Array(4 * active.length)
    }
    let m = 0
    for (const i of active) {
      const c = box[5 * i + 4] as number
      ev[m++] = (box[5 * i] as number) * CODES + 2 * c + 1
      ev[m++] = (box[5 * i + 2] as number) * CODES + 2 * c
    }
    const e = ev.subarray(0, m).sort()
    count.fill(0)
    const now: number[] = []
    let on = false
    for (let i = 0; i < m;) {
      const x = Math.floor((e[i] as number) / CODES)
      while (i < m && Math.floor((e[i] as number) / CODES) === x) {
        const code = (e[i++] as number) - x * CODES
        const c = code >> 1
        count[c] = (count[c] as number) + (code & 1 ? 1 : -1)
      }
      const is = metal(count)
      if (is !== on) {
        now.push(x - OFF)
        on = is
      }
    }
    if (lim) probe(now, lo, lim, narrow)
    if (lim || wantCorners) turns(open, now, lo, corners, narrow)
    // Extend identical spans, close the others.
    const ny: number[] = []
    let j = 0
    for (let i = 0; i < now.length; i += 2) {
      const a = now[i] as number
      const b = now[i + 1] as number
      while (j < open.length && (open[j] as number) < a) {
        area += emit(out, open, openY, j, lo)
        j += 2
      }
      if (open[j] === a && open[j + 1] === b) {
        ny.push(openY[j / 2] as number)
        j += 2
      } else {
        if (j < open.length && open[j] === a) {
          area += emit(out, open, openY, j, lo)
          j += 2
        }
        ny.push(lo)
      }
    }
    while (j < open.length) {
      area += emit(out, open, openY, j, lo)
      j += 2
    }
    open = now
    openY = ny
  }
  return {
    rects: out.done(), area, narrow, corners: corners.done()
  }
}

function emit(
  out: Ints, open: number[], openY: number[], j: number, y: number
): bigint {
  const a = open[j] as number
  const b = open[j + 1] as number
  const y0 = openY[j / 2] as number
  out.push(a, y0, b, y)
  return BigInt(b - a) * BigInt(y - y0)
}

function probe(
  now: number[], y: number, lim: Limits, narrow: Narrow[]
): void {
  for (let i = 0; i + 1 < now.length; i++) {
    if (narrow.length >= MOST) return
    const d = (now[i + 1] as number) - (now[i] as number)
    const kind = i % 2 === 0 ? 'width' : 'space'
    if (d < (kind === 'width' ? lim.line : lim.space)) {
      narrow.push({ kind, at: [now[i] as number, y], size: d })
    }
  }
}

// Classify every boundary vertex on one slab edge.
function turns(
  below: number[], above: number[], y: number, out: Ints,
  narrow: Narrow[]
): void {
  let i = 0
  let j = 0
  while (i < below.length || j < above.length) {
    const a = i < below.length ? below[i] as number : Infinity
    const b = j < above.length ? above[j] as number : Infinity
    const x = Math.min(a, b)
    const sw = i % 2 === 1
    const nw = j % 2 === 1
    if (a === x) i++
    if (b === x) j++
    const se = i % 2 === 1
    const ne = j % 2 === 1
    const mask = (ne ? 1 : 0) | (nw ? 2 : 0) | (sw ? 4 : 0) |
      (se ? 8 : 0)
    if (mask === 5 || mask === 10) {
      if (narrow.length < MOST) {
        narrow.push({ kind: 'point', at: [x, y], size: 0 })
      }
    }
    const bits = (mask & 1) + (mask >> 1 & 1) + (mask >> 2 & 1) +
      (mask >> 3 & 1)
    if (bits === 1 || bits === 3) out.push(x, y, mask)
  }
}

// Diagonal corner to corner minima across void and across metal.
export function diagonals(
  corners: Int32Array, lim: Limits
): Narrow[] {
  const out: Narrow[] = []
  const size = Math.max(lim.line, lim.space)
  const cells = new Map<number, number[]>()
  const key = (x: number, y: number): number =>
    (Math.floor(x / size) + 4096) * 16777216 +
    Math.floor(y / size) + 4096
  const n = corners.length / 3
  for (let i = 0; i < n; i++) {
    const k = key(corners[3 * i] as number,
      corners[3 * i + 1] as number)
    const c = cells.get(k)
    if (c) c.push(i)
    else cells.set(k, [i])
  }
  // Opposed masks: NE with SW, NW with SE, and their complements.
  const facing: Record<number, number> = {
    1: 4, 2: 8, 14: 11, 13: 7
  }
  for (let i = 0; i < n; i++) {
    const x = corners[3 * i] as number
    const y = corners[3 * i + 1] as number
    const m = corners[3 * i + 2] as number
    const want = facing[m]
    if (want === undefined) continue
    const empty = m < 4
    const left = m === 2 || m === 13
    const d = empty ? lim.space : lim.line
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const c = cells.get(key(x + a * size, y + b * size))
        if (!c) continue
        for (const j of c) {
          if (corners[3 * j + 2] !== want) continue
          const dx = (x - (corners[3 * j] as number)) *
            (left ? -1 : 1)
          const dy = y - (corners[3 * j + 1] as number)
          if (dx < 0 || dy < 0 || (dx === 0 && dy === 0)) continue
          const r2 = dx * dx + dy * dy
          if (r2 >= d * d) continue
          out.push({
            kind: empty ? 'space' : 'width', at: [x, y],
            size: Math.sqrt(r2)
          })
          if (out.length >= MOST) return out
        }
      }
    }
  }
  return out
}

const flip = (r: Rect): Rect => [r[1], r[0], r[3], r[2]]

// All width and spacing minima of the union in both axes.
export function measure(g: Layers, lim: Limits): {
  region: Region; narrow: Narrow[]
} {
  const region = sweep(g, lim, true)
  const t = sweep({
    conductor: g.conductor.map(flip), field: g.field.map(flip),
    clear: g.clear.map(flip), cut: g.cut.map(flip),
    mark: g.mark.map(flip)
  }, lim)
  const other = t.narrow.filter(v => v.kind !== 'point')
    .map((v): Narrow => ({ ...v, at: [v.at[1], v.at[0]] }))
  const narrow = [
    ...region.narrow, ...other, ...diagonals(region.corners, lim)
  ]
  return { region, narrow }
}

// Component id per rectangle of a sweep.  Shared edges join,
// points do not.  A sweep never leaves two side by side.
export function components(rects: Int32Array): Int32Array {
  const n = rects.length / 4
  const up = new Int32Array(n)
  for (let i = 0; i < n; i++) up[i] = i
  const find = (a: number): number => {
    let i = a
    while (up[i] !== i) {
      up[i] = up[up[i] as number] as number
      i = up[i] as number
    }
    return i
  }
  const starts = new Map<number, number[]>()
  const ends = new Map<number, number[]>()
  const put = (
    m: Map<number, number[]>, y: number, i: number
  ): void => {
    const l = m.get(y)
    if (l) l.push(i)
    else m.set(y, [i])
  }
  for (let i = 0; i < n; i++) {
    put(starts, rects[4 * i + 1] as number, i)
    put(ends, rects[4 * i + 3] as number, i)
  }
  const x0 = (i: number): number => rects[4 * i] as number
  const x1 = (i: number): number => rects[4 * i + 2] as number
  for (const [y, above] of starts) {
    const below = ends.get(y)
    if (!below) continue
    above.sort((a, b) => x0(a) - x0(b))
    below.sort((a, b) => x0(a) - x0(b))
    let j = 0
    for (const a of above) {
      while (j < below.length &&
        x1(below[j] as number) <= x0(a)) j++
      for (let k = j; k < below.length &&
        x0(below[k] as number) < x1(a); k++) {
        up[find(a)] = find(below[k] as number)
      }
    }
  }
  for (let i = 0; i < n; i++) up[i] = find(i)
  return up
}

// Rectangle holding a point, or -1.  Half-open on both axes.
export function locate(
  rects: Int32Array, x: number, y: number
): number {
  for (let i = 0; i < rects.length; i += 4) {
    if ((rects[i] as number) <= x && x < (rects[i + 2] as number) &&
      (rects[i + 1] as number) <= y &&
      y < (rects[i + 3] as number)) return i / 4
  }
  return -1
}
