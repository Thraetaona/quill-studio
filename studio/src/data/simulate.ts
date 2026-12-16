// Synthetic cooldown sweeps.  Every output is labeled Practice.
import type { Kernel } from '../kernel/host'
import { reflection, TOPOLOGY } from '../kernel/physics'
import type { Line, Load, Mode, Topology } from '../kernel/physics'
import { pole } from './pole'

export type Stress = 'second-pole' | 'spike' | 'ripple'

export interface SimInput {
  channel: 'witness' | 'device'
  line: Line
  load: Load
  topology: Topology
  // Null for a state without a usable resonance.
  mode: Mode | null
  full: boolean
  stress: Stress[]
  runIndex: number
  points: number
}

export interface SimTrace {
  f: Float64Array
  re: Float64Array
  im: Float64Array
  // The response without cable, gain or noise.
  bare: Float64Array
  usable: boolean
  note: string
}

export class Xorshift {
  s: number
  constructor(seed: number) { this.s = (seed >>> 0) || 1 }

  next(): number {
    let x = this.s
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.s = x >>> 0
    return this.s
  }

  unit(): number { return this.next() / 4294967296 }

  // One pair of independent normal deviates.
  pair(): [number, number] {
    const a = (this.next() + 0.5) / 4294967296
    const b = (this.next() + 0.5) / 4294967296
    const r = Math.sqrt(-2 * Math.log(a))
    const t = 2 * Math.PI * b
    return [r * Math.cos(t), r * Math.sin(t)]
  }
}

export const SEEDS = { witness: 0x13579bdf, device: 0x2468ace1 }
export const DELAYS = { witness: 38e-9, device: 12e-9 }
export const NOISE = 2e-4

// Smooth response of the same launch into a matched far end.
export function background(
  k: Kernel, line: Line, f: Float64Array
): Float64Array {
  const matched: Load = {
    Rc: line.Z, Llead: 0, LJ: 0, CJ: 0, Gp: 0, D2: 0, D3: 0,
    Lstrip: 1e-30, Cgt: 0, Cgb: 0, Cg0: 0, Ggate: 0
  }
  return reflection(k, line, matched, TOPOLOGY.strip, f)
}

export function simulate(k: Kernel, i: SimInput): SimTrace {
  const m = i.mode
  const n = i.points
  const f = new Float64Array(n)
  const lo = m ? m.f0 - 8 * m.f0 / m.Ql : 4e9
  const hi = m ? m.f0 + 8 * m.f0 / m.Ql : 8e9
  for (let j = 0; j < n; j++) f[j] = lo + (hi - lo) * j / (n - 1)
  const mid = (lo + hi) / 2
  const half = (hi - lo) / 2
  let bare: Float64Array
  let note = ''
  if (i.full || !m) {
    bare = reflection(k, i.line, i.load, i.topology, f)
    const b = background(k, i.line, f)
    let least = Infinity
    for (let j = 0; j < n; j++) {
      least = Math.min(least,
        Math.hypot(b[2 * j] as number, b[2 * j + 1] as number))
    }
    if (least > 0.5) {
      for (let j = 0; j < n; j++) {
        const x = bare[2 * j] as number
        const y = bare[2 * j + 1] as number
        const p = b[2 * j] as number
        const q = b[2 * j + 1] as number
        const d = p * p + q * q
        bare[2 * j] = (x * p + y * q) / d
        bare[2 * j + 1] = (y * p - x * q) / d
      }
      note = 'Full circuit over its matched background.'
    } else note = 'Full circuit.  A calibrated reference is needed.'
    if (!m) note = 'No usable resonance.  Swept 4 to 8 GHz.'
  } else {
    const cr = 2 * m.ke / m.kappa
    bare = pole(f, m.f0, m.Ql, cr, 0.03 * cr)
    note = 'One isolated pole with the calculated rates.'
  }
  if (m && i.stress.includes('second-pole')) {
    const cr = 0.3 * 2 * m.ke / m.kappa
    for (let j = 0; j < n; j++) {
      const u = 2 * m.Ql * ((f[j] as number) - m.f0) / m.f0 - 6
      const d = 1 + u * u
      const a = 1 - cr / d
      const b = cr * u / d
      const x = bare[2 * j] as number
      const y = bare[2 * j + 1] as number
      bare[2 * j] = x * a - y * b
      bare[2 * j + 1] = x * b + y * a
    }
  }
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const rng = new Xorshift(SEEDS[i.channel] ^ i.runIndex)
  const tau = DELAYS[i.channel]
  for (let j = 0; j < n; j++) {
    const d = (f[j] as number) - mid
    const x = d / half
    const s = 1 + 0.014 * x
    const t = -2 * Math.PI * d * tau
    const c = Math.cos(t)
    const z = Math.sin(t)
    const gr = s * (0.8 * c - 0.27 * z)
    const gi = s * (0.8 * z + 0.27 * c)
    const p = bare[2 * j] as number
    const q = bare[2 * j + 1] as number
    const [e, h] = rng.pair()
    re[j] = gr * p - gi * q + NOISE * e
    im[j] = gr * q + gi * p + NOISE * h
    if (i.stress.includes('ripple')) {
      re[j] = (re[j] as number) + 0.003 * Math.cos(6 * Math.PI * x)
      im[j] = (im[j] as number) + 0.003 * Math.sin(6 * Math.PI * x)
    }
  }
  if (i.stress.includes('spike') && n > 700) {
    re[700] = (re[700] as number) + 0.05
  }
  return { f, re, im, bare, usable: m !== null, note }
}
