// Correlated draws through the exact inverse.
import type { Kernel } from '../kernel/host'
import { invert } from './inverse'
import type { Inverse, InverseInput, Observed } from './inverse'
import { Xorshift } from './simulate'

// Lower factor of a positive semidefinite matrix.
export function cholesky(a: ArrayLike<number>, n: number):
  Float64Array {
  const l = new Float64Array(n * n)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i * n + j] as number
      for (let k = 0; k < j; k++) {
        s -= (l[i * n + k] as number) * (l[j * n + k] as number)
      }
      if (i === j) {
        if (s < -1e-12 * Math.abs(a[i * n + i] as number)) {
          throw Error('The covariance is not positive')
        }
        l[i * n + i] = Math.sqrt(Math.max(0, s))
      } else {
        const d = l[j * n + j] as number
        l[i * n + j] = d > 0 ? s / d : 0
      }
    }
  }
  return l
}

export interface Interval { mid: number; lo: number; hi: number }

export interface Learned {
  best: Inverse
  v: Interval
  alpha: Interval
  Lterm: Interval
  R: Interval
  LJ: Interval | null
  Ic: Interval | null
  // Endpoints of LJ when CJ and the leads move together.
  LJsystematic: [number, number] | null
  // Series resistance under either loss law.
  Rsystematic: [number, number] | null
  invalid: number
  draws: number
  ok: boolean
  reasons: string[]
}

export interface LearnInput {
  inverse: InverseInput
  draws: number
  seed: number
  // Relative half ranges of the assumed parasitics.
  CJrange: number
  leadRange: number
}

function interval(x: number[]): Interval {
  const s = [...x].sort((a, b) => a - b)
  const at = (q: number): number => {
    const p = q * (s.length - 1)
    const i = Math.floor(p)
    const a = s[i] as number
    const b = s[Math.min(i + 1, s.length - 1)] as number
    return a + (b - a) * (p - i)
  }
  return { mid: at(0.5), lo: at(0.025), hi: at(0.975) }
}

export function learn(k: Kernel, i: LearnInput): Learned {
  const base = i.inverse
  const best = invert(k, base)
  const rng = new Xorshift(i.seed)
  const draw = (o: Observed): Observed => {
    const l = cholesky(o.cov, 2)
    const [a, b] = rng.pair()
    return {
      ...o, f0: o.f0 + (l[0] as number) * a,
      loss: o.loss + (l[2] as number) * a + (l[3] as number) * b
    }
  }
  const all: Inverse[] = []
  let invalid = 0
  for (let n = 0; n < i.draws; n++) {
    try {
      all.push(invert(k, {
        ...base, witness: draw(base.witness),
        device: draw(base.device),
        lineW: { ...base.lineW, Z: best.Z, v: best.v },
        lineD: { ...base.lineD, Z: best.Z, v: best.v }
      }))
    } catch {
      invalid++
    }
  }
  const reasons: string[] = []
  if (invalid > 0.05 * i.draws) {
    reasons.push('More than 5 percent of the draws had no solution')
  }
  if (all.length < 2) throw Error('No draw had a solution')
  const of = (g: (x: Inverse) => number | null): Interval | null => {
    const v = all.map(g).filter((x): x is number => x !== null)
    return v.length > 0.95 * all.length ? interval(v) : null
  }
  let sys: [number, number] | null = null
  if (best.LJ !== null) {
    const ends: number[] = []
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        try {
          const r = invert(k, {
            ...base, load: {
              ...base.load,
              CJ: base.load.CJ * (1 + a * i.CJrange),
              Llead: base.load.Llead * (1 + b * i.leadRange)
            }
          })
          if (r.LJ !== null) ends.push(r.LJ)
        } catch { /* an endpoint without a solution */ }
      }
    }
    if (ends.length === 4) {
      sys = [Math.min(...ends), Math.max(...ends)]
    } else reasons.push('A parasitic endpoint had no solution')
  }
  let rs: [number, number] | null = null
  try {
    const other = invert(k, {
      ...base, lossPower: base.lossPower === 1 ? 0 : 1
    }).R
    rs = [Math.min(best.R, other), Math.max(best.R, other)]
  } catch {
    reasons.push('The other loss law has no solution')
  }
  const near = (
    seen: number | null, model: number, name: string
  ): void => {
    if (seen !== null && Math.abs(seen / model - 1) > 0.15) {
      reasons.push(name + ' coupling differs from its model by ' +
        'more than 15 percent')
    }
  }
  near(base.witness.Qex, best.QexW, 'Witness')
  near(base.device.Qex, best.QexD, 'Device')
  return {
    best, v: of(x => x.v) as Interval,
    alpha: of(x => x.alpha) as Interval,
    Lterm: of(x => x.Lterm) as Interval,
    R: of(x => x.R) as Interval, LJ: of(x => x.LJ),
    Ic: of(x => x.Ic), LJsystematic: sys, Rsystematic: rs,
    invalid, draws: i.draws,
    ok: reasons.length === 0, reasons
  }
}
