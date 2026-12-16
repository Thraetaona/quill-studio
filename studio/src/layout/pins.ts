// Vortex pinning holes.  KK p. 4 and p. 5 are separate
// experiments and their numbers are not combined.
import type { PinKind, PinShape } from '../model/schema'
import { snap } from '../model/units'
import { grow, overlaps } from './cells'
import type { Rect } from './cells'

export interface Section {
  a: readonly [number, number]
  b: readonly [number, number]
}

export interface PinInput {
  kind: PinKind
  shape: PinShape
  strip: boolean
  W: number
  S: number
  line_nm: number
  grid_nm: number
  sections: readonly Section[]
  // Nothing may touch these.
  clear: readonly Rect[]
  hot: readonly Rect[]
  // Already widened by the 30 um exclusion.
  keepout: readonly Rect[]
  field: Rect
}

export interface Pins {
  holes: Rect[]
  // Printed cuts.  One per hole for squares.
  cuts: Rect[]
  tried: number
  removed: number
  density_um2: number
  bandArea_um2: number
  size_nm: number
}

export const OPTICAL = {
  size: 3000, pitch: 12000, lo: 12000, hi: 36000
}
// 1.2 holes per um^2 on a hexagonal lattice.
export const FINE = { size: 300, density: 1.2, lo: 1000, hi: 5000 }

export function hexPitch(density_um2: number): number {
  return 1000 * Math.sqrt(2 / (Math.sqrt(3) * density_um2))
}

// Rows of one grid inside a circle, merged where equal.
export function staircase(r: number, grid: number): Rect[] {
  const out: [number, number, number, number][] = []
  const rows = Math.floor(r / grid)
  for (let j = -rows; j < rows; j++) {
    const far = Math.max(Math.abs(j), Math.abs(j + 1)) * grid
    const x = Math.floor(
      Math.sqrt(Math.max(0, r * r - far * far)) / grid) * grid
    if (x <= 0) continue
    const last = out[out.length - 1]
    if (last && last[2] === x && last[3] === j * grid) {
      last[3] = (j + 1) * grid
    } else out.push([-x, j * grid, x, (j + 1) * grid])
  }
  return out
}

export const NO_PINS: Pins = {
  holes: [], cuts: [], tried: 0, removed: 0, density_um2: 0,
  bandArea_um2: 0, size_nm: 0
}

interface Band { r: Rect; strip: boolean }

function bandsOf(p: PinInput, lo: number, hi: number): Band[] {
  const half = p.W / 2
  const edge = Math.max(1000, p.line_nm)
  const out = half + p.S
  const bands: Band[] = []
  for (const s of p.sections) {
    const x0 = Math.min(s.a[0], s.b[0])
    const x1 = Math.max(s.a[0], s.b[0])
    const y0 = Math.min(s.a[1], s.b[1])
    const y1 = Math.max(s.a[1], s.b[1])
    const level = y0 === y1
    const put = (a: number, b: number, strip: boolean): void => {
      bands.push({
        strip, r: level ? [x0, y0 + a, x1, y0 + b]
          : [x0 + a, y0, x0 + b, y1]
      })
    }
    put(out + lo, out + hi, false)
    put(-out - hi, -out - lo, false)
    if (p.strip && half > edge) put(edge - half, half - edge, true)
  }
  return bands
}

export function placePins(p: PinInput): Pins {
  if (p.kind === 'off') return NO_PINS
  const fine = p.kind === 'fine'
  const size = fine ? FINE.size : OPTICAL.size
  const edge = Math.max(1000, p.line_nm)
  const pitch = fine ? hexPitch(FINE.density) : OPTICAL.pitch
  const rise = fine ? pitch * Math.sqrt(3) / 2 : pitch
  const seen = new Set<number>()
  const holes: Rect[] = []
  let tried = 0
  let band = 0
  const bands = bandsOf(p, fine ? FINE.lo : OPTICAL.lo,
    fine ? FINE.hi : OPTICAL.hi)
  for (const { r, strip } of bands) {
    const near = (l: readonly Rect[]): Rect[] =>
      l.filter(q => overlaps(q, grow(r, edge + size)))
    const block = near(p.keepout)
    const clear = near(p.clear)
    const hot = near(p.hot)
    band += (r[2] - r[0]) * (r[3] - r[1]) / 1e6
    const j0 = Math.ceil((r[1] + size / 2) / rise)
    const j1 = Math.floor((r[3] - size / 2) / rise)
    for (let j = j0; j <= j1; j++) {
      const off = fine && j % 2 !== 0 ? pitch / 2 : 0
      const i0 = Math.ceil((r[0] + size / 2 - off) / pitch)
      const i1 = Math.floor((r[2] - size / 2 - off) / pitch)
      for (let i = i0; i <= i1; i++) {
        const x = snap(i * pitch + off, p.grid_nm)
        const y = snap(j * rise, p.grid_nm)
        const key = x * 8388608 + y
        if (seen.has(key)) continue
        tried++
        const h: Rect = [
          x - size / 2, y - size / 2, x + size / 2, y + size / 2
        ]
        const g = grow(h, edge)
        if (block.some(q => overlaps(q, h))) continue
        const inside = p.field[0] <= g[0] && p.field[1] <= g[1] &&
          g[2] <= p.field[2] && g[3] <= p.field[3]
        if (strip) {
          const ok = hot.some(q => q[0] <= g[0] && q[1] <= g[1] &&
            g[2] <= q[2] && g[3] <= q[3])
          if (!ok) continue
        } else if (!inside || clear.some(q => overlaps(q, g))) {
          continue
        }
        seen.add(key)
        holes.push(h)
      }
    }
  }
  let cuts = holes
  if (p.shape === 'staircase') {
    const s = staircase(size / 2, p.grid_nm)
    cuts = holes.flatMap(h => {
      const x = (h[0] + h[2]) / 2
      const y = (h[1] + h[3]) / 2
      return s.map((q): Rect =>
        [q[0] + x, q[1] + y, q[2] + x, q[3] + y])
    })
  }
  return {
    holes, cuts, tried, removed: tried - holes.length,
    density_um2: band > 0 ? holes.length / band : 0,
    bandArea_um2: band, size_nm: size
  }
}
