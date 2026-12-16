// From confirmed clicks to a printable bridge.  Coordinates are nm
// about the window center until the polygons are emitted.
import { hashJson } from '../io/digest'
import { rectPoly } from '../io/gdsWrite'
import type { Poly } from '../io/gdsWrite'
import { KernelError } from '../kernel/host'
import type { Kernel } from '../kernel/host'
import * as P from '../kernel/physics'
import { DECKS } from '../model/deck'
import { PORT_NAME } from '../model/schema'
import type {
  DeckId, Film, Patch, Port, Pt, Stamp
} from '../model/schema'
import { snap } from '../model/units'
import {
  CHECKS, cross, FIDUCIALS, KEY, rect, strip, vernier
} from './cells'
import type { Rect } from './cells'
import {
  clipConvex, depth, hull, inside, segments, segmentToPolygon,
  toPolygon
} from './polygon'
import { registerStamp, mapPoint } from './register'
import type { Registered } from './register'
import { sweep } from './regions'

export interface PatchInput {
  host: [number, number]
  // Mark rectangles of the frozen mother, absolute.
  marks: Rect[]
  gate: boolean
  stamp: Stamp
  patch: Patch
  deckId: DeckId
  bridge: Film
  crossDielectric: boolean
}

export function patchKey(i: PatchInput): string {
  const { accepted, ...patch } = i.patch
  void accepted
  return hashJson({ ...i, patch })
}

export interface Obstacle {
  id: string
  label: string
  ring: Pt[]
  // Required clear distance from the wire edge.
  gap: number
}

export interface Wire {
  port: Port
  method: 'direct' | 'HV' | 'VH' | 'search'
  // Centerline from landing center to contact center.
  path: Pt[]
  cost: number
  length_nm: number
  chamfered: boolean
  // Drawn metal, window-relative.
  shapes: Pt[][]
  lead: P.Leads | null
  // Smallest clear distance minus its requirement.
  slack_nm: number
  nearest: string
}

export interface Contact {
  port: 'T' | 'B'
  at: Pt
  // Margin of the opening inside its own tab and off the other
  // plate, after the overlay budget.  Negative fails.
  own_nm: number
  foreign_nm: number
  enclosure_nm: number
  need_nm: number
}

export interface Blocked {
  port: Port
  object: string
  at: Pt
  waypoint: boolean
}

export interface PatchResult {
  key: string
  reg: Registered
  traces: { id: string; role: string; ring: Pt[] }[]
  overlap: Pt[]
  contacts: Contact[]
  wires: Wire[]
  blocked: Blocked | null
  missing: string[]
  polys: Poly[]
  lead_H: number | null
  order: string
  ok: boolean
}

export const LANDING: Record<Port, Pt> = {
  T: [-70000, 0], B: [70000, 0], G: [0, -70000]
}
// Patch metal on each 24 um landing.
export const PAD = 16000
const HALF = 100000

const ring = (r: Rect): Pt[] => [
  [r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]
]
const square = (p: Pt, w: number): Rect => rect(p[0], p[1], w, w)
const span = (p: Pt, q: Pt): number =>
  Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1])

interface Grid { x0: number; y0: number; step: number; n: number }

const WHOLE: Grid = { x0: -HALF, y0: -HALF, step: 500, n: 401 }

interface Field { edges: Uint8Array; near: Uint8Array }

// Forbidden and crowded edges for one net on one grid.
function field(
  g: Grid, list: readonly Obstacle[], half: number, border: number
): Field {
  const { n, step } = g
  const edges = new Uint8Array(n * n)
  const near = new Uint8Array(n * n)
  // Bits E, N, W, S and the same edge seen from the far node.
  const mark = (
    m: Uint8Array, i: number, east: boolean
  ): void => {
    m[i] = (m[i] as number) | (east ? 1 : 2)
    const j = east ? i + 1 : i + n
    m[j] = (m[j] as number) | (east ? 4 : 8)
  }
  const inner = HALF - border
  for (let y = 0; y < n; y++) {
    const ny = g.y0 + y * step
    for (let x = 0; x < n; x++) {
      const nx = g.x0 + x * step
      const i = y * n + x
      const out = Math.abs(nx) > inner || Math.abs(ny) > inner
      if (x + 1 < n && (out || Math.abs(nx + step) > inner)) {
        mark(edges, i, true)
      }
      if (y + 1 < n && (out || Math.abs(ny + step) > inner)) {
        mark(edges, i, false)
      }
    }
  }
  for (const o of list) {
    const d = half + o.gap
    const far = d + 2000
    const reach = far + step
    let a = Infinity
    let b = Infinity
    let c = -Infinity
    let e = -Infinity
    for (const [x, y] of o.ring) {
      a = Math.min(a, x)
      b = Math.min(b, y)
      c = Math.max(c, x)
      e = Math.max(e, y)
    }
    const col = (x: number): number =>
      Math.max(0, Math.min(n - 1, x))
    const i0 = col(Math.floor((a - reach - g.x0) / step))
    const i1 = col(Math.ceil((c + reach - g.x0) / step))
    const j0 = col(Math.floor((b - reach - g.y0) / step))
    const j1 = col(Math.ceil((e + reach - g.y0) / step))
    const w = i1 - i0 + 1
    const dist = new Float64Array(w * (j1 - j0 + 1))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        dist[(j - j0) * w + i - i0] = toPolygon(o.ring,
          g.x0 + i * step, g.y0 + j * step)
      }
    }
    const test = (
      i: number, j: number, p: number, q: number, east: boolean
    ): void => {
      const m = Math.min(p, q)
      if (Math.max(p, q) >= far + step) return
      let s = m
      if (m >= d && Math.max(p, q) < far + step) {
        const x = g.x0 + i * step
        const y = g.y0 + j * step
        s = segmentToPolygon(o.ring, [x, y],
          east ? [x + step, y] : [x, y + step])
      }
      if (s < d) mark(edges, j * n + i, east)
      else if (s < far) mark(near, j * n + i, east)
    }
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const at = (j - j0) * w + i - i0
        const p = dist[at] as number
        if (i < i1) test(i, j, p, dist[at + 1] as number, true)
        if (j < j1) test(i, j, p, dist[at + w] as number, false)
      }
    }
  }
  return { edges, near }
}

type Node = [number, number]

// Cost in um of an axial node path, or null when it is blocked.
function price(g: Grid, f: Field, p: readonly Node[]):
  number | null {
  let cost = 0
  let last = ''
  const um = g.step / 1000
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i] as Node
    const b = p[i + 1] as Node
    const dx = Math.sign(b[0] - a[0])
    const dy = Math.sign(b[1] - a[1])
    if (dx === 0 && dy === 0) continue
    const dir = dx + ',' + dy
    if (last && dir !== last) cost += 6
    last = dir
    const bit = dx > 0 ? 1 : dy > 0 ? 2 : dx < 0 ? 4 : 8
    let [x, y] = a
    while (x !== b[0] || y !== b[1]) {
      const k = y * g.n + x
      if ((f.edges[k] as number) & bit) return null
      cost += (f.near[k] as number) & bit ? 1.25 * um : um
      x += dx
      y += dy
    }
  }
  return cost
}

interface Leg {
  nodes: Node[]
  cost: number
  method: Wire['method']
}

function leg(
  k: Kernel, g: Grid, f: Field, s: Node, t: Node
): Leg | { blocked: number } {
  const tries: [Wire['method'], Node[]][] =
    s[0] === t[0] || s[1] === t[1] ? [['direct', [s, t]]]
      : [['HV', [s, [t[0], s[1]], t]], ['VH', [s, [s[0], t[1]], t]]]
  let best: Leg | null = null
  for (const [method, nodes] of tries) {
    const cost = price(g, f, nodes)
    if (cost !== null && (!best || cost < best.cost)) {
      best = { method, nodes, cost }
    }
  }
  if (best) return best
  const r = P.route(k, {
    x0: g.x0, y0: g.y0, step: g.step, nx: g.n, ny: g.n, sx: s[0],
    sy: s[1], tx: t[0], ty: t[1], edges: f.edges, near: f.near
  })
  if (!r.found) return { blocked: r.blocked }
  const nodes: Node[] = []
  for (let i = 0; i < r.nodes.length; i += 2) {
    nodes.push([r.nodes[i] as number, r.nodes[i + 1] as number])
  }
  return { nodes, cost: r.cost, method: 'search' }
}

// Straight runs only, or null on a double back.
function tidy(p: readonly Pt[]): Pt[] | null {
  const out: Pt[] = []
  for (const q of p) {
    const b = out[out.length - 1]
    if (b && b[0] === q[0] && b[1] === q[1]) continue
    const a = out[out.length - 2]
    if (a && b) {
      const ux = b[0] - a[0]
      const uy = b[1] - a[1]
      const vx = q[0] - b[0]
      const vy = q[1] - b[1]
      if (ux * vy === uy * vx) {
        if (ux * vx + uy * vy < 0) return null
        out.pop()
      }
    }
    out.push(q)
  }
  return out
}

interface Routed {
  path: Pt[]
  cost: number
  method: Wire['method']
}

const GAP_MARK = 5000

class Router {
  readonly k: Kernel
  readonly i: PatchInput
  readonly line: number
  readonly space: number
  readonly U: number
  readonly base: Record<Port, Obstacle[]>
  private fields = new Map<string, Field>()

  constructor(
    k: Kernel, i: PatchInput, U: number,
    base: Record<Port, Obstacle[]>
  ) {
    this.k = k
    this.i = i
    this.U = U
    this.base = base
    const d = DECKS[i.deckId]
    this.line = d.line_nm
    this.space = d.space_nm
  }

  around(port: Port, others: readonly Wire[]): Obstacle[] {
    return [
      ...this.base[port],
      ...others.flatMap(w => w.shapes.map((r): Obstacle => ({
        id: 'wire-' + w.port,
        label: 'the ' + PORT_NAME[w.port] + ' wire',
        ring: r, gap: Math.max(this.space, 2000)
      })))
    ]
  }

  route(port: Port, to: Pt, others: readonly Wire[]):
    Routed | Blocked {
    const first = this.on(WHOLE, port, to, others)
    if ('path' in first) return first
    // One finer tile about the stuck corridor.
    const half = 50000
    const from = LANDING[port]
    const mid: Pt = [
      snap((from[0] + to[0]) / 2, 500),
      snap((from[1] + to[1]) / 2, 500)
    ]
    const fits = [from, to, ...this.i.patch.waypoints[port]]
      .every(q => Math.abs(q[0] - mid[0]) <= half &&
        Math.abs(q[1] - mid[1]) <= half)
    if (!fits) return first
    const fine = this.on({
      x0: mid[0] - half, y0: mid[1] - half, step: 250, n: 401
    }, port, to, others)
    return 'path' in fine ? fine : first
  }

  private on(
    g: Grid, port: Port, to: Pt, others: readonly Wire[]
  ): Routed | Blocked {
    const half = this.i.patch.width_nm / 2
    const list = this.around(port, others)
    const key = port + g.step + (others.length
      ? hashJson(others.map(w => w.shapes)) : '')
    let f = this.fields.get(key)
    if (!f) {
      f = field(g, list, half, half + this.U)
      this.fields.set(key, f)
    }
    const node = (p: Pt): Node => [
      Math.round((p[0] - g.x0) / g.step),
      Math.round((p[1] - g.y0) / g.step)
    ]
    const at = (p: Node): Pt =>
      [g.x0 + p[0] * g.step, g.y0 + p[1] * g.step]
    const way = this.i.patch.waypoints[port]
    const lost = way.find(p => node(p).some(v => v < 0 ||
      v >= g.n))
    if (lost) {
      return {
        port, at: lost, object: 'the window border',
        waypoint: true
      }
    }
    const stops = [LANDING[port], ...way, to].map(node)
    const path: Pt[] = []
    let cost = 0
    let method: Wire['method'] = 'direct'
    for (let i = 0; i + 1 < stops.length; i++) {
      const r = leg(this.k, g, f, stops[i] as Node,
        stops[i + 1] as Node)
      if ('blocked' in r) {
        const q = r.blocked >= 0
          ? at([r.blocked % g.n, Math.floor(r.blocked / g.n)])
          : at(stops[i + 1] as Node)
        return {
          port, at: q, object: this.nearest(list, q, to, half),
          waypoint: way.length > 0
        }
      }
      if (r.method !== 'direct') method = r.method
      cost += r.cost + (i > 0 ? 6 : 0)
      path.push(...r.nodes.map(at))
    }
    const clean = tidy(path)
    if (!clean || clean.length < 2) {
      return {
        port, at: to, object: 'a waypoint that doubles back',
        waypoint: true
      }
    }
    return { path: clean, cost, method }
  }

  // First obstacle between the stuck point and the goal.
  private nearest(
    list: readonly Obstacle[], q: Pt, to: Pt, half: number
  ): string {
    let best = 'the window border'
    let d = HALF - Math.max(Math.abs(q[0]), Math.abs(q[1])) - half -
      this.U
    for (const o of list) {
      const a = toPolygon(o.ring, q[0], q[1]) - half - o.gap
      const hit = segmentToPolygon(o.ring, q, to) < half + o.gap
      const v = hit ? a - 1e6 : a
      if (v < d) {
        d = v
        best = o.label
      }
    }
    return best
  }
}

function obstacles(
  i: PatchInput, U: number, rings: Map<string, Pt[]>,
  overlap: Pt[], opens: Partial<Record<'T' | 'B', Rect>>
): Record<Port, Obstacle[]> {
  const deck = DECKS[i.deckId]
  const gap = deck.space_nm + U
  const all: Obstacle[] = []
  const put = (
    id: string, label: string, r: Pt[], g = gap
  ): void => { all.push({ id, label, ring: r, gap: g }) }
  for (const [j, [x, y]] of FIDUCIALS.entries()) {
    for (const r of cross(x, y, 20000, 3000)) {
      put('mark' + j, 'a registration cross', ring(r), GAP_MARK)
    }
  }
  put('key', 'the key square', ring(rect(KEY[0], KEY[1], 5000,
    5000)), GAP_MARK)
  for (const [x, y] of CHECKS) {
    put('check', 'a check square', ring(rect(x, y, 6000, 6000)),
      GAP_MARK)
  }
  if (overlap.length > 2) put('overlap', 'the junction', overlap)
  for (const [id, r] of rings) {
    if (id.startsWith('bubble')) put(id, 'a bubble', r)
  }
  const top = rings.get('top')
  const bottom = rings.get('bottom')
  const tip = rings.get('gate-tip')
  const hbn = rings.get('hbn')
  const land = (p: Port, size = 24000): Pt[] =>
    ring(square(LANDING[p], size))
  const out: Record<Port, Obstacle[]> = { T: [], B: [], G: [] }
  const want: Port[] = i.gate ? ['T', 'B', 'G'] : ['T', 'B']
  for (const port of ['T', 'B', 'G'] as const) {
    const l = [...all]
    const add = (id: string, label: string, r: Pt[]): void => {
      l.push({ id, label, ring: r, gap })
    }
    for (const other of want) {
      if (other !== port) {
        add('land-' + other, 'the ' + other + ' landing',
          land(other))
      }
    }
    if (port !== 'B') {
      add('tongue', 'the ground tongue',
        ring([70000, -10000, 100000, 10000]))
    }
    if (port !== 'T' && top) add('top', 'the top plate', top)
    if (port !== 'B' && bottom) {
      add('bottom', 'the bottom plate', bottom)
    }
    for (const q of ['T', 'B'] as const) {
      const r = opens[q]
      if (r && q !== port) {
        add('open-' + q, 'the other opening', ring(r))
      }
    }
    if (port !== 'G' && i.gate && tip) {
      add('gate-tip', 'the gate corridor', tip)
    }
    if (!i.crossDielectric && hbn) add('hbn', 'the hBN', hbn)
    out[port] = l
  }
  return out
}

const near = (a: number, b: number): boolean =>
  Math.abs(a - b) < 1e-9

// Metal of one routed net and its exact final clearances.
function draw(
  k: Kernel, i: PatchInput, port: Port, r: Routed,
  list: readonly Obstacle[]
): Wire {
  const w = i.patch.width_nm
  const deck = DECKS[i.deckId]
  const gate = port === 'G'
  const cap = gate ? 0 : i.patch.capture_nm / 2
  const a = r.path[0] as Pt
  const z = r.path[r.path.length - 1] as Pt
  const pads: Rect[] = [square(a, PAD)]
  if (!gate) pads.push(square(z, i.patch.capture_nm))
  const move = (p: Pt, q: Pt, d: number): Pt => [
    p[0] + Math.sign(q[0] - p[0]) * d,
    p[1] + Math.sign(q[1] - p[1]) * d
  ]
  const b = r.path[1] as Pt
  const y = r.path[r.path.length - 2] as Pt
  const only = r.path.length === 2
  // Both end segments must clear their pads by a wire width.
  const clean = only ? span(a, z) > PAD / 2 + cap
    : span(a, b) > PAD / 2 + w && (gate || span(y, z) > cap + w) &&
      r.path.slice(1).every(p =>
        !(Math.abs(p[0] - a[0]) < PAD / 2 + w &&
          Math.abs(p[1] - a[1]) < PAD / 2 + w)) &&
      (gate || r.path.slice(0, -1).every(p =>
        !(Math.abs(p[0] - z[0]) < cap + w &&
          Math.abs(p[1] - z[1]) < cap + w)))
  const total = r.path.slice(1).reduce((s, q, j) =>
    s + span(r.path[j] as Pt, q), 0)
  const trial = (chamfer: number): {
    shapes: Pt[][]; length: number
  } | null => {
    if (!clean) return null
    const p = [...r.path]
    p[0] = move(a, b, PAD / 2)
    p[p.length - 1] = move(z, y, cap)
    try {
      const o = P.outline(k, p.flat(), w, deck.grid_nm, chamfer)
      const xy = Array.from(o.xy)
      if (xy.length / 2 > 199) return null
      const pts: Pt[] = []
      for (let j = 0; j < xy.length; j += 2) {
        pts.push([xy[j] as number, xy[j + 1] as number])
      }
      return {
        shapes: [...pads.map(ring), pts],
        length: o.length * 1e9 + PAD / 2 + cap
      }
    } catch (e) {
      if (e instanceof KernelError) return null
      throw e
    }
  }
  const manhattan = (): { shapes: Pt[][]; length: number } => {
    const s = sweep({
      conductor: [...pads, ...strip(r.path, w)], field: [],
      clear: [], cut: [], mark: []
    })
    const out: Pt[][] = []
    for (let j = 0; j < s.rects.length; j += 4) {
      out.push(ring([
        s.rects[j] as number, s.rects[j + 1] as number,
        s.rects[j + 2] as number, s.rects[j + 3] as number
      ]))
    }
    return { shapes: out, length: total }
  }
  let best = deck.diagonals ? trial(2 * w) : null
  let slack = best ? slackOf(k, i.host, best.shapes, list) : null
  let chamfered = best !== null &&
    !near(best.length, total)
  if (!best || !slack || slack.nm < 0) {
    best = trial(0) ?? manhattan()
    slack = slackOf(k, i.host, best.shapes, list)
    chamfered = false
  }
  const lead = gate ? null : P.leads(k, [{
    length: best.length * 1e-9, width: w * 1e-9,
    thickness: i.bridge.thickness_m, sheet: i.bridge.sheet_H
  }])
  return {
    port, method: r.method, path: r.path, cost: r.cost,
    length_nm: best.length, chamfered, shapes: best.shapes, lead,
    slack_nm: slack.nm, nearest: slack.label
  }
}

// Exact segment distances from the kernel.  Equality is decided in
// integers here.
export function slackOf(
  k: Kernel, host: readonly [number, number],
  shapes: readonly Pt[][], list: readonly Obstacle[]
): { nm: number; label: string } {
  let best = { nm: Infinity, label: '' }
  for (const o of list) {
    const r = o.ring.map(([x, y]): Pt =>
      [Math.round(x), Math.round(y)])
    const need = Math.ceil(o.gap)
    const rows: number[] = []
    let hit = false
    for (const s of shapes) {
      const p = s[0] as Pt
      const q = r[0] as Pt
      if (inside(r, p[0], p[1]) || inside(s, q[0], q[1])) hit = true
      for (let a = 0; a < s.length; a++) {
        const u = s[a] as Pt
        const v = s[(a + 1) % s.length] as Pt
        for (let b = 0; b < r.length; b++) {
          const c = r[b] as Pt
          const d = r[(b + 1) % r.length] as Pt
          rows.push(
            u[0] + host[0], u[1] + host[1], v[0] + host[0],
            v[1] + host[1], c[0] + host[0], c[1] + host[1],
            d[0] + host[0], d[1] + host[1], need)
        }
      }
    }
    let d2 = hit ? 0 : Infinity
    for (let a = 0; a < rows.length && !hit; a += 9 * 32768) {
      const part = P.pairs(k, rows.slice(a, a + 9 * 32768))
      for (let j = 0; j < part.d2.length; j++) {
        if (part.cls[2 * j] !== 0) d2 = 0
        d2 = Math.min(d2, part.d2[j] as number)
      }
    }
    let nm = Math.sqrt(d2) - need
    // A tie within rounding counts as the inclusive minimum.
    if (nm < 0 && d2 >= need * need * (1 - 1e-12)) nm = 0
    if (nm < best.nm) best = { nm, label: o.label }
  }
  return best
}

function permutations(p: Port[]): Port[][] {
  if (p.length < 2) return [p]
  return p.flatMap(x => permutations(p.filter(y => y !== x))
    .map(r => [x, ...r]))
}

// Distance between two drawn nets.
function between(a: Wire, b: Wire): number {
  let d = Infinity
  for (const s of a.shapes) {
    for (const t of b.shapes) {
      const p = s[0] as Pt
      const q = t[0] as Pt
      if (inside(t, p[0], p[1]) || inside(s, q[0], q[1])) return 0
      for (let i = 0; i < s.length; i++) {
        for (let j = 0; j < t.length; j++) {
          d = Math.min(d, segments(s[i] as Pt,
            s[(i + 1) % s.length] as Pt, t[j] as Pt,
            t[(j + 1) % t.length] as Pt))
        }
      }
    }
  }
  return d
}

export function solvePatch(k: Kernel, i: PatchInput): PatchResult {
  const deck = DECKS[i.deckId]
  const reg = registerStamp(k, i.stamp, deck)
  const out: PatchResult = {
    key: patchKey(i), reg, traces: [], overlap: [], contacts: [],
    wires: [], blocked: null, missing: [], polys: [], lead_H: null,
    order: '', ok: false
  }
  if (!reg.H) return out
  const H = reg.H
  const rings = new Map<string, Pt[]>()
  for (const t of i.patch.traces) {
    let r = t.points_px.map(p => mapPoint(H, p))
    if (r.length < 3) continue
    let s = 0
    for (let j = 0; j < r.length; j++) {
      const a = r[j] as Pt
      const b = r[(j + 1) % r.length] as Pt
      s += a[0] * b[1] - b[0] * a[1]
    }
    if (s < 0) r = r.reverse()
    rings.set(t.role === 'bubble' ? t.id : t.role, r)
    out.traces.push({ id: t.id, role: t.role, ring: r })
  }
  const top = rings.get('top')
  const bottom = rings.get('bottom')
  if (!top) out.missing.push('the top plate outline')
  if (!bottom) out.missing.push('the bottom plate outline')
  if (top && bottom) {
    // Hulls contain the true overlap, which errs on the safe side.
    out.overlap = clipConvex(hull(top), hull(bottom))
  }
  const ends: Partial<Record<Port, Pt>> = {}
  for (const port of ['T', 'B', 'G'] as const) {
    const t = i.patch.targets[port]
    if (!t) continue
    const p = mapPoint(H, t)
    ends[port] = [snap(p[0], 500), snap(p[1], 500)]
  }
  const want: Port[] = i.gate ? ['T', 'B', 'G'] : ['T', 'B']
  const name = { T: 'top', B: 'bottom', G: 'gate' }
  for (const p of want) {
    if (!ends[p]) out.missing.push('a ' + name[p] + ' contact')
  }
  const U = reg.U_nm
  const half = i.patch.opening_nm / 2
  const opens: Partial<Record<'T' | 'B', Rect>> = {}
  for (const port of ['T', 'B'] as const) {
    const at = ends[port]
    const own = port === 'T' ? top : bottom
    const other = port === 'T' ? bottom : top
    if (!at) continue
    const r = square(at, i.patch.opening_nm)
    opens[port] = r
    const c = ring(r)
    let mine = own ? Infinity : -Infinity
    let far = other ? Infinity : -Infinity
    if (own) {
      for (const [x, y] of c) mine = Math.min(mine, depth(own, x, y))
      // A concave notch may reach between the corners.
      if (own.some(([x, y]) => inside(c, x, y))) {
        mine = Math.min(mine, -1)
      }
    }
    if (other) {
      for (let j = 0; j < 4; j++) {
        far = Math.min(far, segmentToPolygon(other, c[j] as Pt,
          c[(j + 1) % 4] as Pt))
      }
    }
    out.contacts.push({
      port, at, own_nm: mine - U, foreign_nm: far - U,
      enclosure_nm: i.patch.capture_nm / 2 - half,
      need_nm: Math.max(deck.line_nm, deck.placement_nm * Math.SQRT2)
    })
  }
  if (out.missing.length || !Number.isFinite(U)) return out
  const lost = want.find(p => (ends[p] as Pt).some(v =>
    Math.abs(v) > HALF))
  if (lost) {
    out.blocked = {
      port: lost, at: ends[lost] as Pt, waypoint: false,
      object: 'the window border'
    }
    return out
  }
  const base = obstacles(i, U, rings, out.overlap, opens)
  const router = new Router(k, i, U, base)
  const gap = Math.max(deck.space_nm, 2000)
  const run = (order: Port[]): {
    wires: Wire[]; blocked: Blocked | null; cost: number
  } => {
    const wires: Wire[] = []
    for (const p of order) {
      const r = router.route(p, ends[p] as Pt, wires)
      if (!('path' in r)) return { wires, blocked: r, cost: Infinity }
      wires.push(draw(k, i, p, r, router.around(p, wires)))
    }
    return {
      wires, blocked: null,
      cost: wires.reduce((s, w) => s + w.cost, 0)
    }
  }
  // Nets that never meet do not need an order search.
  const alone = want.map(p => run([p]))
  const stuck = alone.find(x => x.blocked)
  let chosen: ReturnType<typeof run> & { order: string }
  const free = !stuck && alone.every((a, x) => alone.every((b, y) =>
    y <= x || between(a.wires[0] as Wire, b.wires[0] as Wire) >= gap))
  if (stuck) {
    chosen = {
      wires: alone.flatMap(x => x.wires), blocked: stuck.blocked,
      cost: Infinity, order: ''
    }
  } else if (free) {
    chosen = {
      wires: alone.flatMap(x => x.wires), blocked: null, cost: 0,
      order: want.join('')
    }
  } else {
    const all = permutations(want)
      .map(o => ({ ...run(o), order: o.join('') }))
      .sort((a, b) => a.cost === b.cost
        ? (a.order < b.order ? -1 : 1) : a.cost - b.cost)
    chosen = all[0] as (typeof all)[0]
  }
  out.wires = [...chosen.wires]
    .sort((a, b) => want.indexOf(a.port) - want.indexOf(b.port))
  out.blocked = chosen.blocked
  out.order = chosen.order
  const leads = out.wires.filter(w => w.port !== 'G')
  if (leads.length === 2) {
    out.lead_H = leads.reduce((s, w) =>
      s + (w.lead as P.Leads).Llead, 0)
  }
  out.ok = reg.ok && !out.blocked && out.contacts.every(c =>
    c.own_nm >= 0 && c.foreign_nm >= 0 &&
    c.enclosure_nm >= c.need_nm) &&
    out.wires.length === want.length &&
    out.wires.every(w => w.slack_nm >= 0)
  out.polys = emit(i, out, opens)
  return out
}

// Lead inductance while a hand still moves.  The wire takes the
// shortest square path through its bends and keeps the corner cut
// of the last real route.  The worker's answer replaces it.
export function sketchLead(
  k: Kernel, i: PatchInput, last: PatchResult
): number | null {
  const H = last.reg.H
  if (!H) return null
  const far = (p: readonly Pt[]): number => p.slice(1).reduce(
    (s, q, j) => s + span(p[j] as Pt, q), 0)
  let sum = 0
  for (const port of ['T', 'B'] as const) {
    const t = i.patch.targets[port]
    const w = last.wires.find(x => x.port === port)
    if (!t || !w) return null
    const path = [LANDING[port], ...i.patch.waypoints[port],
      mapPoint(H, t)]
    const bent = i.patch.waypoints[port].length > 0
    const length = bent ? far(path) - far(w.path) + w.length_nm
      : Math.max(far(path), w.length_nm)
    sum += P.leads(k, [{
      length: Math.max(1, length) * 1e-9,
      width: i.patch.width_nm * 1e-9,
      thickness: i.bridge.thickness_m, sheet: i.bridge.sheet_H
    }]).Llead
  }
  return sum
}

// Absolute polygons of the second mask.
function emit(
  i: PatchInput, r: PatchResult,
  opens: Partial<Record<'T' | 'B', Rect>>
): Poly[] {
  const [ox, oy] = i.host
  const out: Poly[] = []
  const put = (layer: number, p: readonly Pt[]): void => {
    out.push({
      layer, datatype: 0, xy: p.flatMap(q => [q[0] + ox, q[1] + oy])
    })
  }
  for (const p of ['T', 'B'] as const) {
    const o = opens[p]
    if (o) put(20, ring(o))
  }
  for (const w of r.wires) {
    for (const s of w.shapes) put(w.port === 'G' ? 22 : 21, s)
  }
  for (const v of vernier(ox, oy, 1, DECKS[i.deckId].vernier_nm)) {
    out.push(rectPoly(21, v))
  }
  for (const m of i.marks) out.push(rectPoly(24, m))
  return out
}
