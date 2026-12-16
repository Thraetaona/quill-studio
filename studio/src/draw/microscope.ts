// Practice camera.  A seeded software raster, with its exact truth
// kept apart from anything a real photo import may use.
import { Xorshift } from '../data/simulate'
import { CHECKS, cross, FIDUCIALS, KEY, rect } from '../layout/cells'
import { hull } from '../layout/polygon'
import type { Pt } from '../model/schema'

export const SIZE = 1536

// Chip um about the window center to photo pixels.
export function camera(x: number, y: number): Pt {
  const d = 1 + 0.00018 * x - 0.00011 * y
  return [
    768 + (6.1 * x - 0.32 * y) / d, 768 - (0.28 * x + 6.18 * y) / d
  ]
}

export function uncamera(u: number, v: number): Pt {
  // (6.1 - a p) x + (-0.32 - b p) y = p, and the same for q.
  const p = u - 768
  const q = 768 - v
  const a = 6.1 - 0.00018 * p
  const b = -0.32 + 0.00011 * p
  const c = 0.28 - 0.00018 * q
  const e = 6.18 + 0.00011 * q
  const det = a * e - b * c
  return [(p * e - b * q) / det, (a * q - c * p) / det]
}

export type SceneId = 'first' | 'bubble' | 'gate'

export interface Circle { x: number; y: number; r: number }

// All in um about the window center.
export interface Scene {
  id: SceneId
  title: string
  seed: number
  hbn: Pt[]
  top: Pt[]
  bottom: Pt[]
  bubbles: Circle[]
  // Reserved strip for a side gate.
  corridor: Pt[] | null
  targets: { T: Pt; B: Pt; G: Pt | null }
}

function flake(
  rng: Xorshift, cx: number, cy: number, w: number, h: number,
  deg: number
): Pt[] {
  const a = w / 2
  const b = h / 2
  const ring: Pt[] = [
    [-a, -b], [0, -b], [a, -b], [a, 0], [a, b], [0, b], [-a, b],
    [-a, 0]
  ]
  const p = ring.map(([x, y]): Pt => {
    const dx = 2 * rng.unit() - 1
    const dy = 2 * rng.unit() - 1
    return [x + dx, y + dy]
  })
  const c = Math.cos(deg * Math.PI / 180)
  const s = Math.sin(deg * Math.PI / 180)
  return hull(p).map(([x, y]): Pt =>
    [cx + c * x - s * y, cy + s * x + c * y])
}

const HBN: Pt[] = [[-40, -27], [40, -27], [40, 27], [-40, 27]]

const TABLE: Record<SceneId, {
  title: string; seed: number; a: number; b: number
}> = {
  first: { title: 'First stamp', seed: 17, a: 6, b: -5 },
  bubble: { title: 'Bubble', seed: 71, a: 12, b: -9 },
  gate: { title: 'Gate', seed: 211, a: 4, b: -4 }
}

export function scene(id: SceneId): Scene {
  const t = TABLE[id]
  const rng = new Xorshift(t.seed)
  const top = flake(rng, -12, 4, 36, 20, t.a)
  const bottom = flake(rng, 12, -4, 36, 20, t.b)
  return {
    id, title: t.title, seed: t.seed, hbn: HBN, top, bottom,
    bubbles: id === 'bubble' ? [{ x: -46, y: 2, r: 9 }]
      : id === 'gate' ? [{ x: 48, y: 10, r: 8 }] : [],
    corridor: id === 'gate'
      ? [[-5, -58], [5, -58], [5, -22], [-5, -22]] : null,
    targets: {
      T: [-23, 4], B: [23, -4], G: id === 'gate' ? [0, -22] : null
    }
  }
}

export const SCENES: readonly SceneId[] = ['first', 'bubble', 'gate']

// A circle as a polygon that contains it.
export function disk(c: Circle, n = 24): Pt[] {
  const r = c.r / Math.cos(Math.PI / n)
  return Array.from({ length: n }, (_, i): Pt => {
    const t = 2 * Math.PI * i / n
    return [c.x + r * Math.cos(t), c.y + r * Math.sin(t)]
  })
}

export interface Truth {
  marks: Pt[]
  key: Pt
  checks: Pt[]
}

export function truth(): Truth {
  const at = ([x, y]: readonly [number, number]): Pt =>
    camera(x / 1000, y / 1000)
  return {
    marks: FIDUCIALS.map(at), key: at(KEY), checks: CHECKS.map(at)
  }
}

// ----- raster -----

type Rgb = [number, number, number]

const SUBSTRATE: Rgb = [92, 104, 116]
const METAL: Rgb = [205, 200, 190]
const HBN_RGB: Rgb = [150, 138, 188]
const TOP_RGB: Rgb = [60, 150, 170]
const BOTTOM_RGB: Rgb = [190, 122, 74]
const BUBBLE_RGB: Rgb = [226, 226, 236]
const GATE_RGB: Rgb = [214, 186, 110]

class Raster {
  readonly n: number
  readonly c: Float32Array

  constructor(n: number) {
    this.n = n
    this.c = new Float32Array(3 * n * n)
    for (let i = 0; i < n * n; i++) this.c.set(SUBSTRATE, 3 * i)
  }

  // Even-odd fill with four vertical samples per pixel row.
  fill(p: readonly Pt[], rgb: Rgb, alpha: number): void {
    const n = this.n
    let y0 = Infinity
    let y1 = -Infinity
    for (const q of p) {
      y0 = Math.min(y0, q[1])
      y1 = Math.max(y1, q[1])
    }
    const a = Math.max(0, Math.floor(y0))
    const b = Math.min(n - 1, Math.ceil(y1))
    const cover = new Float32Array(n)
    for (let y = a; y <= b; y++) {
      cover.fill(0)
      let any = false
      for (let s = 0; s < 4; s++) {
        const yy = y - 0.5 + (s + 0.5) / 4
        const xs: number[] = []
        for (let i = 0; i < p.length; i++) {
          const u = p[i] as Pt
          const v = p[(i + 1) % p.length] as Pt
          if ((u[1] <= yy) !== (v[1] <= yy)) {
            xs.push(u[0] + (yy - u[1]) * (v[0] - u[0]) /
              (v[1] - u[1]))
          }
        }
        xs.sort((g, h) => g - h)
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const l = (xs[i] as number) + 0.5
          const r = (xs[i + 1] as number) + 0.5
          const i0 = Math.max(0, Math.floor(l))
          const i1 = Math.min(n - 1, Math.floor(r))
          for (let x = i0; x <= i1; x++) {
            const w = Math.min(r, x + 1) - Math.max(l, x)
            if (w > 0) {
              cover[x] = (cover[x] as number) + w / 4
              any = true
            }
          }
        }
      }
      if (!any) continue
      for (let x = 0; x < n; x++) {
        const w = Math.min(1, cover[x] as number) * alpha
        if (w === 0) continue
        const k = 3 * (y * n + x)
        for (let j = 0; j < 3; j++) {
          const o = this.c[k + j] as number
          this.c[k + j] = o + w * ((rgb[j] as number) - o)
        }
      }
    }
  }

  stroke(p: readonly Pt[], rgb: Rgb, alpha: number, w: number):
    void {
    for (let i = 0; i < p.length; i++) {
      const a = p[i] as Pt
      const b = p[(i + 1) % p.length] as Pt
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const x = -(b[1] - a[1]) / d * w / 2
      const y = (b[0] - a[0]) / d * w / 2
      this.fill([
        [a[0] + x, a[1] + y], [b[0] + x, b[1] + y],
        [b[0] - x, b[1] - y], [a[0] - x, a[1] - y]
      ], rgb, alpha)
    }
  }

  // Separable Gaussian soft focus.
  blur(sigma: number): void {
    const n = this.n
    const r = Math.ceil(3 * sigma)
    const k: number[] = []
    let sum = 0
    for (let i = -r; i <= r; i++) {
      const g = Math.exp(-i * i / (2 * sigma * sigma))
      k.push(g)
      sum += g
    }
    const line = new Float32Array(n)
    for (const [step, jump] of [[3, 3 * n], [3 * n, 3]] as const) {
      for (let a = 0; a < n; a++) {
        for (let j = 0; j < 3; j++) {
          const at = a * jump + j
          for (let i = 0; i < n; i++) {
            let s = 0
            for (let q = -r; q <= r; q++) {
              const m = Math.min(n - 1, Math.max(0, i + q))
              s += (this.c[at + m * step] as number) *
                (k[q + r] as number)
            }
            line[i] = s / sum
          }
          for (let i = 0; i < n; i++) {
            this.c[at + i * step] = line[i] as number
          }
        }
      }
    }
  }
}

export interface Photo {
  width: number
  height: number
  rgba: Uint8ClampedArray<ArrayBuffer>
}

export function renderScene(id: SceneId): Photo {
  const s = scene(id)
  const g = new Raster(SIZE)
  const map = (p: readonly Pt[]): Pt[] =>
    p.map(([x, y]) => camera(x, y))
  const box = (
    r: readonly [number, number, number, number]
  ): Pt[] => {
    const [a, b, c, d] = r.map(x => x / 1000) as
      [number, number, number, number]
    return map([[a, b], [c, b], [c, d], [a, d]])
  }
  // Mother ground beyond the window, then the isolated landings.
  const far = 200000
  const w = 100000
  for (const r of [
    [-far, w, far, far], [-far, -far, far, -w], [-far, -w, -w, w],
    [w, -w, far, w]
  ] as const) g.fill(box(r), METAL, 1)
  g.fill(box(rect(-70000, 0, 24000, 24000)), METAL, 1)
  g.fill(box(rect(70000, 0, 24000, 24000)), METAL, 1)
  g.fill(box([70000, -10000, 110000, 10000]), METAL, 1)
  // The signal line enters from the west.
  g.fill(box([-110000, -6000, -70000, 6000]), METAL, 1)
  if (id === 'gate') {
    g.fill(box(rect(0, -70000, 24000, 24000)), GATE_RGB, 1)
    g.fill(box([-3000, -110000, 3000, -70000]), GATE_RGB, 1)
  }
  for (const [x, y] of FIDUCIALS) {
    for (const r of cross(x, y, 20000, 3000)) {
      g.fill(box(r), METAL, 1)
    }
  }
  g.fill(box(rect(KEY[0], KEY[1], 5000, 5000)), METAL, 1)
  for (const [x, y] of CHECKS) {
    g.fill(box(rect(x, y, 6000, 6000)), METAL, 1)
  }
  g.fill(map(s.hbn), HBN_RGB, 0.55)
  g.stroke(map(s.hbn), [196, 186, 226], 0.7, 2)
  g.fill(map(s.bottom), BOTTOM_RGB, 0.62)
  g.stroke(map(s.bottom), [238, 168, 110], 0.9, 2.4)
  g.fill(map(s.top), TOP_RGB, 0.62)
  g.stroke(map(s.top), [110, 216, 232], 0.9, 2.4)
  for (const b of s.bubbles) {
    g.fill(map(disk(b)), BUBBLE_RGB, 0.5)
    g.stroke(map(disk({ ...b, r: b.r * 0.82 })),
      [255, 255, 255], 0.6, 2)
  }
  g.blur(1.2)
  const out = new Uint8ClampedArray(4 * SIZE * SIZE)
  const rng = new Xorshift(s.seed ^ 0x5bd1e995)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const dx = (x - 768) / 768
      const dy = (y - 768) / 768
      const light = 1 - 0.12 * Math.min(1, (dx * dx + dy * dy) / 2)
      const grain = 6 * rng.unit() - 3
      for (let j = 0; j < 3; j++) {
        out[4 * i + j] = (g.c[3 * i + j] as number) * light + grain
      }
      out[4 * i + 3] = 255
    }
  }
  return { width: SIZE, height: SIZE, rgba: out }
}

// ----- suggestions on any photo -----

export function luminance(p: Photo): Float32Array {
  const n = p.width * p.height
  const g = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    g[i] = 0.2126 * (p.rgba[4 * i] as number) +
      0.7152 * (p.rgba[4 * i + 1] as number) +
      0.0722 * (p.rgba[4 * i + 2] as number)
  }
  return g
}

export interface Gray {
  width: number
  height: number
  data: Float32Array
}

export interface Suggestion { at: Pt; score: number }

const HALF = 15

let templates: Float32Array[] | null = null

function crosses(): Float32Array[] {
  if (templates) return templates
  templates = []
  const n = 2 * HALF + 1
  for (const span of [9, 15, 21, 27]) {
    for (const thick of [1, 3, 5]) {
      for (let deg = -12; deg <= 12; deg += 3) {
        const c = Math.cos(deg * Math.PI / 180)
        const s = Math.sin(deg * Math.PI / 180)
        const t = new Float32Array(n * n)
        for (let y = -HALF; y <= HALF; y++) {
          for (let x = -HALF; x <= HALF; x++) {
            const u = Math.abs(c * x + s * y)
            const v = Math.abs(-s * x + c * y)
            const a = Math.max(u, v)
            const b = Math.min(u, v)
            if (a <= span / 2 && b <= thick / 2) {
              t[(y + HALF) * n + x + HALF] = 1
            }
          }
        }
        let mean = 0
        for (const z of t) mean += z
        mean /= t.length
        let q = 0
        for (let i = 0; i < t.length; i++) {
          t[i] = (t[i] as number) - mean
          q += (t[i] as number) ** 2
        }
        const r = Math.sqrt(q)
        for (let i = 0; i < t.length; i++) {
          t[i] = (t[i] as number) / r
        }
        templates.push(t)
      }
    }
  }
  return templates
}

function patchAt(g: Gray, x: number, y: number):
  Float32Array | null {
  const n = 2 * HALF + 1
  if (x < HALF || y < HALF || x >= g.width - HALF ||
    y >= g.height - HALF) return null
  const p = new Float32Array(n * n)
  let mean = 0
  for (let j = 0; j < n; j++) {
    const from = (y - HALF + j) * g.width + x - HALF
    for (let i = 0; i < n; i++) {
      const v = g.data[from + i] as number
      p[j * n + i] = v
      mean += v
    }
  }
  mean /= p.length
  let q = 0
  for (let i = 0; i < p.length; i++) {
    p[i] = (p[i] as number) - mean
    q += (p[i] as number) ** 2
  }
  const r = Math.sqrt(q)
  if (!(r > 1e-6)) return null
  for (let i = 0; i < p.length; i++) p[i] = (p[i] as number) / r
  return p
}

// Mean of f by f blocks about a click, with the block that holds
// the click at index (half, half).
function shrink(g: Gray, at: Pt, f: number, half: number): Gray {
  const n = 2 * half + 1
  const data = new Float32Array(n * n)
  const x0 = Math.round(at[0]) - half * f - (f >> 1)
  const y0 = Math.round(at[1]) - half * f - (f >> 1)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let y = 0; y < f; y++) {
        const v = Math.max(0, Math.min(g.height - 1, y0 + j * f + y))
        for (let x = 0; x < f; x++) {
          const u = Math.max(0, Math.min(g.width - 1,
            x0 + i * f + x))
          s += g.data[v * g.width + u] as number
        }
      }
      data[j * n + i] = s / (f * f)
    }
  }
  return { width: n, height: n, data }
}

// Best cross near a click, or null when it is not certain.  The
// templates see several reductions of the photo.
export function snapCross(
  g: Gray, at: Pt, radius: number
): Suggestion | null {
  let best: Suggestion | null = null
  let size = 1
  for (const f of [1, 2, 3, 4, 6, 8]) {
    const r = Math.max(2, Math.min(16, Math.round(radius / f)))
    const half = r + HALF + 2
    const c = snapLevel(shrink(g, at, f, half), [half, half], r)
    if (c && (!best || c.score > best.score)) {
      const mid = Math.round(at[0]) - (f >> 1) + (f - 1) / 2
      const mid2 = Math.round(at[1]) - (f >> 1) + (f - 1) / 2
      best = {
        score: c.score,
        at: [mid + (c.at[0] - half) * f, mid2 + (c.at[1] - half) * f]
      }
      size = f
    }
  }
  if (!best) return null
  // A full-resolution centroid removes the block rounding.
  const b = snapBlob(g, best.at, HALF * size)
  if (b && Math.hypot(b.at[0] - best.at[0],
    b.at[1] - best.at[1]) <= 1.5 * size) {
    return { at: b.at, score: best.score }
  }
  return best
}

function snapLevel(g: Gray, at: Pt, radius: number):
  Suggestion | null {
  const r = radius
  const cx = Math.round(at[0])
  const cy = Math.round(at[1])
  const n = 2 * r + 1
  const list = crosses()
  const score = new Float32Array(n * n).fill(-1)
  const scoreAt = (x: number, y: number): number => {
    const p = patchAt(g, x, y)
    if (!p) return -1
    let best = 0
    for (const t of list) {
      let s = 0
      for (let i = 0; i < t.length; i++) {
        s += (t[i] as number) * (p[i] as number)
      }
      best = Math.max(best, Math.abs(s))
    }
    return best
  }
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      score[(y + r) * n + x + r] = scoreAt(cx + x, cy + y)
    }
  }
  let bi = 0
  for (let i = 1; i < score.length; i++) {
    if ((score[i] as number) > (score[bi] as number)) bi = i
  }
  const bx = bi % n - r
  const by = Math.floor(bi / n) - r
  const top = score[bi] as number
  if (top < 0.8) return null
  const get = (x: number, y: number): number =>
    Math.abs(x) > r || Math.abs(y) > r ? -1
      : score[(y + r) * n + x + r] as number
  // The next separate local maximum must be clearly weaker.
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (Math.hypot(x - bx, y - by) <= 3) continue
      const s = get(x, y)
      if (s <= top - 0.08) continue
      let local = true
      for (let j = -1; j <= 1 && local; j++) {
        for (let i = -1; i <= 1; i++) {
          if (get(x + i, y + j) > s) local = false
        }
      }
      if (local) return null
    }
  }
  const refine = (a: number, b: number, c: number): number => {
    const d = a - 2 * b + c
    return d < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d)))
      : 0
  }
  const px = cx + bx
  const py = cy + by
  return {
    score: top,
    at: [
      px + refine(scoreAt(px - 1, py), top, scoreAt(px + 1, py)),
      py + refine(scoreAt(px, py - 1), top, scoreAt(px, py + 1))
    ]
  }
}

// Centroid of one bright or dark blob, for the square targets.
export function snapBlob(
  g: Gray, at: Pt, radius: number
): Suggestion | null {
  const r = Math.round(radius)
  const cx = Math.round(at[0])
  const cy = Math.round(at[1])
  const v: number[] = []
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= g.width || y >= g.height) {
        return null
      }
      v.push(g.data[y * g.width + x] as number)
    }
  }
  const s = [...v].sort((a, b) => a - b)
  const lo = s[Math.floor(s.length * 0.05)] as number
  const hi = s[Math.floor(s.length * 0.95)] as number
  if (hi - lo < 12) return null
  const seed = g.data[cy * g.width + cx] as number
  const bright = seed > (lo + hi) / 2
  let m = 0
  let sx = 0
  let sy = 0
  const n = 2 * r + 1
  const inside = new Uint8Array(n * n)
  const stack = [r * n + r]
  while (stack.length) {
    const i = stack.pop() as number
    if (inside[i]) continue
    const x = i % n
    const y = Math.floor(i / n)
    const z = v[i] as number
    const w = bright ? (z - lo) / (hi - lo) : (hi - z) / (hi - lo)
    if (w < 0.3) continue
    inside[i] = 1
    // A blob that leaves the patch is not a check square.
    if (x === 0 || y === 0 || x === n - 1 || y === n - 1) return null
    m += w
    sx += w * x
    sy += w * y
    stack.push(i - 1, i + 1, i - n, i + n)
  }
  if (m < 20) return null
  return { at: [cx - r + sx / m, cy - r + sy / m], score: 1 }
}

// Strongest gradient near a click, for flake edges.
export function snapEdge(
  g: Gray, at: Pt, radius: number
): Suggestion | null {
  const r = Math.max(2, Math.round(radius))
  const cx = Math.round(at[0])
  const cy = Math.round(at[1])
  const list: { x: number; y: number; m: number; d: number }[] = []
  const v = (x: number, y: number): number =>
    g.data[y * g.width + x] as number
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 1 || y < 1 || x >= g.width - 1 ||
        y >= g.height - 1) continue
      const gx = v(x + 1, y - 1) + 2 * v(x + 1, y) +
        v(x + 1, y + 1) - v(x - 1, y - 1) - 2 * v(x - 1, y) -
        v(x - 1, y + 1)
      const gy = v(x - 1, y + 1) + 2 * v(x, y + 1) +
        v(x + 1, y + 1) - v(x - 1, y - 1) - 2 * v(x, y - 1) -
        v(x + 1, y - 1)
      list.push({
        x, y, m: Math.hypot(gx, gy),
        d: Math.hypot(x - at[0], y - at[1])
      })
    }
  }
  if (list.length < 9) return null
  const mid = (a: number[]): number => {
    const s = a.sort((p, q) => p - q)
    return s[s.length >> 1] as number
  }
  const med = mid(list.map(x => x.m))
  const mad = mid(list.map(x => Math.abs(x.m - med)))
  let best = list[0] as (typeof list)[0]
  for (const c of list) {
    if (c.d <= r && (c.m > best.m || best.d > r)) best = c
  }
  if (best.m < med + 4 * mad || best.m < 8) return null
  return { at: [best.x, best.y], score: best.m }
}
