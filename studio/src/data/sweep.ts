// Screening of an imported sweep before any fit.  Nothing here
// filters, resamples or drops a sample silently.
import type { Trace1 } from './touchstone'
import { ImportError } from './touchstone'

export interface Sweep {
  // Interleaved f, re, im in rising frequency.
  rows: Float64Array
  // Index of each row in the original file.
  index: Int32Array
  reversed: boolean
}

// Monotone runs, split where the direction changes.
export function splitSweeps(t: Trace1): Sweep[] {
  const n = t.f.length
  const out: Sweep[] = []
  let a = 0
  while (a < n) {
    let b = a + 1
    let dir = 0
    while (b < n) {
      const d = Math.sign((t.f[b] as number) -
        (t.f[b - 1] as number))
      if (d === 0) {
        throw new ImportError(0, 'Sample ' + (b + 1) +
          ' repeats a frequency.  Separate or average the sweeps.')
      }
      if (dir !== 0 && d !== dir) break
      dir = d
      b++
    }
    const m = b - a
    const rows = new Float64Array(3 * m)
    const index = new Int32Array(m)
    for (let i = 0; i < m; i++) {
      const k = dir < 0 ? b - 1 - i : a + i
      rows[3 * i] = t.f[k] as number
      rows[3 * i + 1] = t.re[k] as number
      rows[3 * i + 2] = t.im[k] as number
      index[i] = k
    }
    out.push({ rows, index, reversed: dir < 0 })
    a = b
  }
  return out
}

// Coherent mean of repeated frequencies, an explicit user choice.
export function averageRepeats(t: Trace1): Trace1 {
  const m = new Map<number, [number, number, number]>()
  for (let i = 0; i < t.f.length; i++) {
    const f = t.f[i] as number
    const c = m.get(f) ?? [0, 0, 0]
    c[0] += t.re[i] as number
    c[1] += t.im[i] as number
    c[2]++
    m.set(f, c)
  }
  const keys = [...m.keys()].sort((a, b) => a - b)
  const mean = (i: 0 | 1): Float64Array => Float64Array.from(keys,
    k => {
      const c = m.get(k) as [number, number, number]
      return c[i] / c[2]
    })
  return {
    ...t, f: Float64Array.from(keys), re: mean(0), im: mean(1),
    notes: [...t.notes, 'Repeated frequencies were averaged']
  }
}

export const MIN_FIT = 81
export const MAX_FIT = 65536

// Rows inside one band, or the reason a fit cannot start.
export function selectBand(
  s: Sweep, band: readonly [number, number] | null
): Float64Array {
  const n = s.rows.length / 3
  let a = 0
  let b = n
  if (band) {
    while (a < n && (s.rows[3 * a] as number) < band[0]) a++
    while (b > a && (s.rows[3 * b - 3] as number) > band[1]) b--
  }
  if (b - a < MIN_FIT) {
    throw new ImportError(0, 'A fit needs at least 81 samples')
  }
  if (b - a > MAX_FIT) {
    throw new ImportError(0,
      'Select a band of at most 65536 samples')
  }
  if (!((s.rows[3 * a] as number) > 0)) {
    throw new ImportError(0, 'Frequencies must be positive')
  }
  return s.rows.slice(3 * a, 3 * b)
}

export interface Minimum { f: number; depth: number }

// Separate resonances in the local slope of the complex trace.
// Speed along the circle peaks at each center.
export function resonances(
  rows: Float64Array, width: number
): Minimum[] {
  const n = rows.length / 3
  const df = ((rows[3 * n - 3] as number) -
    (rows[0] as number)) / (n - 1)
  // Average over a quarter linewidth against sample noise.
  const h = Math.max(2, Math.round(width / (4 * df)))
  if (n < 8 * h) return []
  const speed = new Float64Array(n)
  for (let i = h; i < n - h; i++) {
    const dr = (rows[3 * (i + h) + 1] as number) -
      (rows[3 * (i - h) + 1] as number)
    const di = (rows[3 * (i + h) + 2] as number) -
      (rows[3 * (i - h) + 2] as number)
    speed[i] = Math.hypot(dr, di)
  }
  const sorted = Float64Array.from(speed).sort()
  const floor = sorted[Math.floor(n / 4)] as number
  const top = sorted[n - 1] as number
  const out: Minimum[] = []
  for (let i = h; i < n - h; i++) {
    const v = speed[i] as number
    if (v < floor + 0.06 * (top - floor)) continue
    let peak = true
    for (let k = Math.max(0, i - 2 * h);
      k <= Math.min(n - 1, i + 2 * h); k++) {
      const w = speed[k] as number
      if (w > v || (w === v && k < i)) {
        peak = false
        break
      }
    }
    if (peak) out.push({ f: rows[3 * i] as number, depth: v })
  }
  return out
}
