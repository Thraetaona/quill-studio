// The first mask as net-tagged shapes, then one retained film.
import { hashJson } from '../io/digest'
import { DECKS } from '../model/deck'
import type { MotherSpec } from '../model/schema'
import {
  centerline, coarseCuts, coupler, couplingCell, COUPON, DIE, FIELD,
  fineMarks, grow, HOST, launch, meander, rect, shift, strip,
  vernier, vernierBoxes, X_END, Y_DUT, Y_WIT
} from './cells'
import type { Rect, Shape } from './cells'
import { placePins } from './pins'
import type { Pins, Section } from './pins'
import type { Layers } from './regions'

export const BUILDER = 'mother-1'

export interface PartBox { id: string; label: string; box: Rect }

export interface PortMark {
  id: string
  net: string
  at: [number, number]
}

export interface Row {
  id: 'DUT' | 'WIT'
  y: number
  dx: number
  x0: number
  path: [number, number][]
  heights: number[]
  l_nm: number
}

export interface Seed { net: string; at: [number, number] }

export interface MotherModel {
  spec: MotherSpec
  hot: Shape[]
  clear: Shape[]
  cuts: Shape[]
  marks: Shape[]
  pins: Pins
  parts: PartBox[]
  ports: PortMark[]
  rows: [Row, Row]
  host: [number, number]
  coupon: [number, number]
  // Expected net at a seed point.
  seeds: Seed[]
}

export function geometryHash(spec: MotherSpec): string {
  return hashJson({ builder: BUILDER, spec })
}

// Extra distance kept between any pin hole and a discontinuity.
const X = 30000

class Builder {
  hot: Shape[] = []
  clear: Shape[] = []
  marks: Shape[] = []
  parts: PartBox[] = []
  ports: PortMark[] = []
  seeds: Seed[] = []
  sections: Section[] = []
  keepout: Rect[] = []
  readonly s: MotherSpec
  readonly grid: number

  constructor(s: MotherSpec) {
    this.s = s
    this.grid = DECKS[s.deckId].grid_nm
  }

  add(
    to: Shape[], r: readonly Rect[], dx: number, dy: number,
    net: string, part: string
  ): void {
    for (const q of r) to.push({ r: shift(q, dx, dy), net, part })
  }

  part(id: string, label: string, box: Rect): void {
    this.parts.push({ id, label, box })
  }

  row(id: 'DUT' | 'WIT'): Row {
    const { W_nm: W, S_nm: S } = this.s
    const dut = id === 'DUT'
    const t = id.toLowerCase()
    const [dx, dy] = dut ? this.s.placement.dut :
      this.s.placement.witness
    const y = (dut ? Y_DUT : Y_WIT) + dy
    const c = coupler(
      dut ? this.s.couplerId : this.s.witnessCouplerId
    )
    const inNet = id + '_IN'
    const net = dut ? 'DUT' : 'GND'
    const L = launch(W, S, this.grid,
      DECKS[this.s.deckId].space_nm)
    this.add(this.hot, L.hot, dx, y, inNet, 'launch-' + t)
    this.add(this.clear, L.clear, dx, y, '', 'launch-' + t)
    const cell = couplingCell(c, W, S)
    this.add(this.hot, cell.left, dx, y, inNet, 'coupler-' + t)
    this.add(this.hot, cell.right, dx, y, net, 'coupler-' + t)
    this.add(this.clear, [cell.clear], dx, y, '', 'coupler-' + t)
    const want = dut ? this.s.l_nm : this.s.witness_l_nm
    const m = meander(want, c.x0_nm, this.grid)
    const path = centerline(c.x0_nm, m.heights)
    const body = strip(path, W)
    this.add(this.hot, body, dx, y, net, 'line-' + t)
    const slot = body.map(r => grow(r, S))
    // The witness ground closes flush on the electrical short.
    const last = slot.length - 1
    const z = slot[last] as Rect
    slot[last] = [z[0], z[1], dut ? z[2] : X_END, z[3]]
    this.add(this.clear, slot, dx, y, '', 'line-' + t)
    if (!dut) {
      this.add(this.hot,
        [[X_END, -W / 2, X_END + 5000, W / 2]], dx, y, net,
        'short')
      this.part('short', 'Permanent short', shift(
        [X_END - 20000, -20000, X_END + 20000, 20000], dx, y))
      this.keepout.push(
        shift([X_END - X, -X, X_END + X, X], dx, y))
    }
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i] as [number, number]
      const b = path[i + 1] as [number, number]
      this.sections.push({
        a: [a[0] + dx, a[1] + y], b: [b[0] + dx, b[1] + y]
      })
    }
    const bend = W + 2 * (S + X)
    for (const p of path.slice(1, -1)) {
      this.keepout.push(rect(p[0] + dx, p[1] + y, bend, bend))
    }
    this.keepout.push(shift(
      grow([40000, -320000, 913300, 320000], X), dx, y))
    const top = Math.max(0, ...m.heights)
    this.part('launch-' + t,
      dut ? 'Device launch' : 'Witness launch',
      shift([120000, -80000, 790000, 80000], dx, y))
    this.part('coupler-' + t,
      (dut ? 'Device' : 'Witness') + ' coupler, ' + c.label,
      shift(cell.clear, dx, y))
    this.part('line-' + t,
      dut ? 'Device resonator' : 'Spectator resonator',
      shift([c.x0_nm, -W, X_END, top + W], dx, y))
    this.ports.push(
      { id: inNet, net: inNet, at: [220000 + dx, y] })
    this.seeds.push(
      { net: inNet, at: [220000 + dx, y] },
      { net, at: [c.x0_nm + 2000 + dx, y] },
      { net: 'GND', at: [220000 + dx, y + 260000] },
      { net: 'GND', at: [220000 + dx, y - 260000] }
    )
    return {
      id, y, dx, x0: c.x0_nm, path, heights: m.heights,
      l_nm: m.l_nm
    }
  }

  host(ox: number, oy: number): void {
    const window = rect(ox, oy, 200000, 200000)
    const T = rect(ox - 70000, oy, 24000, 24000)
    const B = rect(ox + 70000, oy, 24000, 24000)
    this.clear.push({ r: window, net: '', part: 'window' })
    this.hot.push(
      { r: T, net: 'DUT', part: 'land-t' },
      { r: B, net: 'GND', part: 'land-b' },
      { r: [ox + 70000, oy - 10000, ox + 110000, oy + 10000],
        net: 'GND', part: 'land-b' }
    )
    this.marks.push(...fineMarks(ox, oy))
    for (const r of vernierBoxes(ox, oy)) {
      this.clear.push({ r, net: '', part: 'vernier' })
      this.keepout.push(grow(r, X))
    }
    for (const r of vernier(ox, oy, -1, 0)) {
      this.marks.push({ r, net: 'BAR', part: 'vernier' })
    }
    this.keepout.push(grow(window, X))
    this.part('window', 'Hosting window', window)
    this.part('land-t', 'Top landing', T)
    this.part('land-b', 'Bottom landing', B)
    this.part('marks', 'Registration crosses',
      rect(ox, oy + 80000, 180000, 20000))
    this.part('vernier', 'Overlay vernier',
      rect(ox, oy + 153000, 90000, 38000))
    this.seeds.push(
      { net: 'DUT', at: [ox - 65000, oy + 5000] },
      { net: 'GND', at: [ox + 65000, oy + 5000] }
    )
  }

  gate(ox: number, oy: number): void {
    const g = rect(ox, oy - 70000, 24000, 24000)
    const lead: Rect = [ox - 3000, 260000, ox + 3000, oy - 70000]
    const pad = rect(ox, 200000, 160000, 160000)
    for (const r of [g, lead, pad]) {
      this.hot.push({ r, net: 'GATE', part: 'gate' })
    }
    const a = grow(lead, 12000)
    const b = grow(pad, 20000)
    this.clear.push({ r: a, net: '', part: 'gate' },
      { r: b, net: '', part: 'gate' })
    this.keepout.push(grow(a, X), grow(b, X),
      [2700000, 400000, 3500000, 850000])
    this.part('gate', 'Gate line', [pad[0], pad[1], pad[2], g[3]])
    this.seeds.push({ net: 'GATE', at: [ox, 200000] },
      { net: 'GATE', at: [ox, oy - 70000] })
    this.ports.push({ id: 'GATE', net: 'GATE', at: [ox, 200000] })
  }

  coupon(kx: number, ky: number): void {
    const shorted = this.s.kelvin === 'short'
    this.clear.push({
      r: rect(kx, ky, 200000, 200000), net: '', part: 'coupon'
    })
    if (shorted) {
      this.hot.push({
        r: rect(kx, ky, 140000, 10000), net: 'KELVIN',
        part: 'coupon'
      })
    } else this.marks.push(...fineMarks(kx, ky))
    for (const a of [-1, 1]) {
      const net = shorted ? 'KELVIN' : a < 0 ? 'K_LEFT' : 'K_RIGHT'
      this.hot.push({
        r: rect(kx + a * 70000, ky, 24000, 24000), net,
        part: 'coupon'
      })
      for (const b of [-1, 1]) {
        const at: [number, number] = [
          kx + a * 420000, ky + b * 230000
        ]
        const pad = rect(at[0], at[1], 160000, 160000)
        const way = strip([
          at, [kx + a * 170000, at[1]],
          [kx + a * 170000, ky + b * 40000],
          [kx + a * 70000, ky + b * 40000], [kx + a * 70000, ky]
        ], 8000)
        this.hot.push({ r: pad, net, part: 'coupon' })
        this.clear.push(
          { r: grow(pad, 20000), net: '', part: 'coupon' })
        this.add(this.hot, way, 0, 0, net, 'coupon')
        this.add(this.clear, way.map(r => grow(r, 12000)), 0, 0,
          '', 'coupon')
        const id = (b > 0 ? 'I' : 'V') + (a < 0 ? '+' : '-')
        this.ports.push({ id, net, at })
        this.seeds.push({ net, at })
      }
    }
    const bay = rect(kx, ky, 1000000, 620000)
    this.keepout.push(grow(bay, X))
    this.part('coupon', 'DC coupon', bay)
  }
}

export function buildMother(spec: MotherSpec): MotherModel {
  const b = new Builder(spec)
  const rows: [Row, Row] = [b.row('DUT'), b.row('WIT')]
  const ox = HOST[0] + spec.placement.dut[0]
  const oy = HOST[1] + spec.placement.dut[1]
  b.host(ox, oy)
  if (spec.gate) b.gate(ox, oy)
  const kx = COUPON[0] + spec.placement.coupon[0]
  const ky = COUPON[1] + spec.placement.coupon[1]
  b.coupon(kx, ky)
  const cuts = coarseCuts()
  for (const c of cuts) b.keepout.push(grow(c.r, X))
  b.part('crosses', 'Coarse crosses',
    rect(200000, 4800000, 100000, 100000))
  b.seeds.push({ net: 'GND', at: [2500000, 2900000] })
  const deck = DECKS[spec.deckId]
  const pins = placePins({
    kind: spec.pins, shape: spec.pinShape, strip: spec.pinStrip,
    W: spec.W_nm, S: spec.S_nm, line_nm: deck.line_nm,
    grid_nm: deck.grid_nm, sections: b.sections,
    clear: b.clear.map(s => s.r), hot: b.hot.map(s => s.r),
    keepout: b.keepout, field: FIELD
  })
  return {
    spec, hot: b.hot, clear: b.clear, cuts, marks: b.marks, pins,
    parts: b.parts, ports: b.ports, rows, host: [ox, oy],
    coupon: [kx, ky], seeds: b.seeds
  }
}

export function motherLayers(m: MotherModel): Layers {
  return {
    conductor: m.hot.map(s => s.r), field: [FIELD],
    clear: m.clear.map(s => s.r),
    cut: [...m.cuts.map(s => s.r), ...m.pins.cuts],
    mark: m.marks.map(s => s.r)
  }
}

// Nonprinting review layers.
export function motherGuides(m: MotherModel): {
  layer: number; r: Rect
}[] {
  const out: { layer: number; r: Rect }[] = []
  for (const r of m.pins.cuts) out.push({ layer: 2, r })
  for (const s of [...m.marks, ...m.cuts]) {
    out.push({ layer: 3, r: s.r })
  }
  const [x, y] = m.host
  const a = 100000
  const t = 1000
  const frame: Rect[] = [
    [x - a, y - a, x + a, y - a + t],
    [x - a, y + a - t, x + a, y + a],
    [x - a, y - a + t, x - a + t, y + a - t],
    [x + a - t, y - a + t, x + a, y + a - t]
  ]
  for (const r of frame) out.push({ layer: 4, r })
  const w = 10000
  const saw: Rect[] = [
    [0, 0, DIE, w], [0, DIE - w, DIE, DIE], [0, w, w, DIE - w],
    [DIE - w, w, DIE, DIE - w]
  ]
  for (const r of saw) out.push({ layer: 5, r })
  for (const p of m.ports) {
    out.push({ layer: 6, r: rect(p.at[0], p.at[1], 2000, 2000) })
  }
  return out
}

// Mark rectangles about the device window only.
export function localMarks(m: MotherModel): Rect[] {
  const w = rect(m.host[0], m.host[1], 200000, 200000)
  return m.marks.filter(s => s.part === 'marks' &&
    w[0] <= s.r[0] && w[1] <= s.r[1] && s.r[2] <= w[2] &&
    s.r[3] <= w[3]).map(s => s.r)
}
