// From two fitted sweeps back to one line and one device.  The
// exact pole and its loss partition come from the kernel.
import type { Kernel } from '../kernel/host'
import { analyze, cpr, TOPOLOGY } from '../kernel/physics'
import type { Cpw, Line, Load, Mode } from '../kernel/physics'

// Center frequency and internal loss 1/Qi of one fit.
export interface Observed {
  f0: number
  loss: number
  // Covariance of the two, row-major.
  cov: [number, number, number, number]
  Qex: number | null
}

export interface InverseInput {
  witness: Observed
  device: Observed
  // Design values.  Z, v and alpha are the starting point.
  lineW: Line
  lineD: Line
  // Known port elements of the device, without Rc.
  load: Load
  // Held by prior calibration.
  fixed: 'C' | 'Z'
  // A sinusoidal unbiased relation turns LJ into Ic.
  sinusoidal: boolean
  Ib: number
  junction: boolean
  // Power of frequency in the loss law.  1 is a common line Q, 0 a
  // common attenuation, as in the practice model.
  lossPower: number
}

export interface Inverse {
  v: number
  Z: number
  alpha: number
  // Whole series inductance at the far end.
  Lterm: number
  R: number
  // R touched zero.  Then rUpper is the useful statement.
  bound: boolean
  rUpper: number
  LJ: number | null
  LJreason: string
  Ic: number | null
  Qline: number
  QexW: number
  QexD: number
}

export class InverseError extends Error {}

// Film sheet inductance that gives one wave speed on the same
// cross section, with the capacitance and field energy held.
export function sheetFrom(c: Cpw, v: number): number | null {
  const s = (1 / (c.C * v * v) - c.Lm) / (c.gc + c.gg)
  return s >= 0 ? s : null
}

type Pair = [number, number]

// Two equations in two unknowns by damped Newton steps.
function solve2(
  fn: (x: Pair) => Pair, start: Pair, lo: Pair, what: string
): Pair {
  let x = start
  let r = fn(x)
  const size = (p: Pair): number => Math.hypot(p[0], p[1])
  for (let i = 0; i < 40; i++) {
    if (size(r) < 1e-12) return x
    const h: Pair = [1e-6, Math.max(1e-6, Math.abs(x[1]) * 1e-6)]
    const p = fn([x[0] + h[0], x[1]])
    const q = fn([x[0], x[1] + h[1]])
    const a = (p[0] - r[0]) / h[0]
    const b = (q[0] - r[0]) / h[1]
    const c = (p[1] - r[1]) / h[0]
    const d = (q[1] - r[1]) / h[1]
    const det = a * d - b * c
    const scale = Math.hypot(a, c) * Math.hypot(b, d)
    if (!(Math.abs(det) > 1e-9 * scale)) {
      throw new InverseError(what + ' is not identifiable')
    }
    const dx = (d * r[0] - b * r[1]) / det
    const dy = (a * r[1] - c * r[0]) / det
    let t = 1
    let better = false
    for (let k = 0; k < 24; k++, t /= 2) {
      const y: Pair = [
        Math.max(lo[0], x[0] - t * dx),
        Math.max(lo[1], x[1] - t * dy)
      ]
      let s: Pair
      try {
        s = fn(y)
      } catch {
        continue
      }
      if (size(s) < size(r)) {
        x = y
        r = s
        better = true
        break
      }
    }
    if (!better) break
  }
  if (size(r) > 1e-8) {
    throw new InverseError(what + ' did not converge')
  }
  return x
}

const loss = (m: Mode): number => m.ki / (2 * Math.PI * m.f0)

export function invert(k: Kernel, i: InverseInput): Inverse {
  const C = 1 / (i.lineW.Z * i.lineW.v)
  const line = (b: Line, v: number, alpha: number): Line => ({
    ...b, v, alpha, Z: i.fixed === 'C' ? 1 / (C * v) : b.Z
  })
  const { witness: w, device: d } = i
  if (!(w.loss > 0)) {
    throw new InverseError('The witness has no resolved loss')
  }
  // Shared line from the permanent short.
  const a0 = w.loss * Math.PI * w.f0 / i.lineW.v
  const s = solve2(x => {
    const m = analyze(k, line(i.lineW, Math.exp(x[0]),
      Math.exp(x[1])), i.load, TOPOLOGY.short, w.f0)
    return [(m.f0 - w.f0) / w.f0, (loss(m) - w.loss) / w.loss]
  }, [Math.log(i.lineW.v), Math.log(a0)], [-Infinity, -Infinity],
  'The line')
  const v = Math.exp(s[0])
  const alpha = Math.exp(s[1])
  const mw = analyze(k, line(i.lineW, v, alpha), i.load,
    TOPOLOGY.short, w.f0)
  const L = line(i.lineD, v,
    alpha * Math.pow(d.f0 / w.f0, i.lossPower))
  const control = analyze(k, L, i.load, TOPOLOGY.short, d.f0)
  if (!(d.f0 < control.f0)) {
    throw new InverseError(
      'The device sits above its control.  Only a bound is possible')
  }
  const series = (x: Pair): Load => ({
    ...i.load, Rc: x[1], Llead: 0, LJ: 0, CJ: 0, Gp: 0,
    Lstrip: Math.exp(x[0]), Cgt: 0, Cgb: 0, Cg0: 0, Ggate: 0
  })
  const miss = (
    load: Load, topo: 1 | 2
  ): Pair => {
    const m = analyze(k, L, load, topo, d.f0)
    return [(m.f0 - d.f0) / d.f0, (loss(m) - d.loss) / d.loss]
  }
  const x0 = Math.PI * d.f0 / (2 * control.f0)
  const w0 = 2 * Math.PI * d.f0
  const guess = L.Z * Math.cos(x0) / Math.sin(x0) / w0
  // Without any series resistance first.
  let Lt = guess
  for (let n = 0; n < 60; n++) {
    const r = miss(series([Math.log(Lt), 0]), 2)[0]
    const e = miss(series([Math.log(Lt) + 1e-6, 0]), 2)[0]
    const step = r / ((e - r) / 1e-6)
    if (!Number.isFinite(step)) break
    Lt *= Math.exp(-Math.max(-1, Math.min(1, step)))
    if (Math.abs(step) < 1e-12) break
  }
  const bare = miss(series([Math.log(Lt), 0]), 2)
  const r0 = Math.PI * L.Z * Math.max(d.loss - loss(control), 0) / 4
  const sigma = Math.sqrt(Math.max(0, d.cov[3]))
  const atLoss = (target: number): Pair => solve2(x => {
    const m = analyze(k, L, series(x), TOPOLOGY.strip, d.f0)
    return [(m.f0 - d.f0) / d.f0, (loss(m) - target) / target]
  }, [Math.log(Lt), Math.max(r0, 1e-9)], [-Infinity, 0],
  'The series pair')
  // More model loss than measured loss at R = 0.
  const bound = bare[1] >= 0
  let R = 0
  if (!bound) {
    const x = atLoss(d.loss)
    Lt = Math.exp(x[0])
    R = x[1]
  }
  let rUpper = R
  const top = d.loss + 2 * sigma
  if (top > (bare[1] + 1) * d.loss) rUpper = atLoss(top)[1]
  let LJ: number | null = null
  let why = 'No junction in this model'
  let mode = analyze(k, L, series([Math.log(Lt), R]),
    TOPOLOGY.strip, d.f0)
  if (i.junction) {
    const left = Lt - i.load.Llead
    if (!(left > 0)) why = 'The leads alone explain this shift'
    else {
      const jj = (x: Pair): Load =>
        ({ ...i.load, LJ: Math.exp(x[0]), Rc: x[1] })
      const cj = 1 + w0 * w0 * i.load.CJ * left
      if (bound) {
        let y = Math.log(left / cj)
        for (let n = 0; n < 60; n++) {
          const r = miss(jj([y, 0]), 1)[0]
          const e = miss(jj([y + 1e-6, 0]), 1)[0]
          const step = r / ((e - r) / 1e-6)
          y -= Math.max(-1, Math.min(1, step))
          if (Math.abs(step) < 1e-12) break
        }
        LJ = Math.exp(y)
      } else {
        const x = solve2(p => miss(jj(p), 1),
          [Math.log(left / cj), R], [-Infinity, 0],
          'The junction inductance')
        LJ = Math.exp(x[0])
        mode = analyze(k, L, jj(x), TOPOLOGY.jj, d.f0)
      }
      why = 'Conditional on the stated CJ, Rp and leads'
    }
  }
  let Ic: number | null = null
  if (LJ !== null && i.sinusoidal) {
    const unit = cpr(k, { I1: 1e-6, I2: 0, delta: 0, Ib: 0, CJ: 0 })
    Ic = Math.hypot(i.Ib, unit.LJ * 1e-6 / LJ)
  }
  const z = line(i.lineW, v, alpha)
  return {
    v, Z: z.Z, alpha, Lterm: Lt, R, bound, rUpper, LJ,
    LJreason: why, Ic, Qline: Math.PI * w.f0 / (v * alpha),
    QexW: 2 * Math.PI * mw.f0 / mw.ke,
    QexD: 2 * Math.PI * mode.f0 / mode.ke
  }
}
