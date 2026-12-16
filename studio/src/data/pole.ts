// The isolated-pole form used to draw and to generate practice
// data.  One copy, shared by the simulator and the plots.

// 1 - (cr + i ci) / (1 + i u) at u = 2 Ql (f - f0) / f0.
export function pole(
  f: ArrayLike<number>, f0: number, Ql: number, cr: number,
  ci: number
): Float64Array {
  const out = new Float64Array(2 * f.length)
  for (let j = 0; j < f.length; j++) {
    const u = 2 * Ql * ((f[j] as number) - f0) / f0
    const d = 1 + u * u
    out[2 * j] = 1 - (cr + ci * u) / d
    out[2 * j + 1] = -(ci - cr * u) / d
  }
  return out
}

export interface Baseline {
  Br: number; Bi: number; m: number; tau: number
  // Ends of the fitted band.
  lo: number; hi: number
}

// Divide by B (1 + m x) exp(-i 2 pi (f - fmid) tau).
export function flatten(
  f: ArrayLike<number>, z: ArrayLike<number>, b: Baseline
): Float64Array {
  const out = new Float64Array(z.length)
  const mid = (b.lo + b.hi) / 2
  const half = (b.hi - b.lo) / 2
  for (let j = 0; j < f.length; j++) {
    const d = (f[j] as number) - mid
    const s = 1 + b.m * d / half
    const t = -2 * Math.PI * d * b.tau
    const c = Math.cos(t)
    const q = Math.sin(t)
    const p = s * (b.Br * c - b.Bi * q)
    const r = s * (b.Br * q + b.Bi * c)
    const n = p * p + r * r
    const x = z[2 * j] as number
    const y = z[2 * j + 1] as number
    out[2 * j] = (x * p + y * r) / n
    out[2 * j + 1] = (y * p - x * r) / n
  }
  return out
}
