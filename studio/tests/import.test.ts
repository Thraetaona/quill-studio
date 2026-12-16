// Reading sweeps and fitting circles against the SciPy fixtures.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { csvCell, csvTable, parseCsv, parseCsvTrace } from
  '../src/data/csv'
import { Xorshift } from '../src/data/simulate'
import { averageRepeats, selectBand, splitSweeps } from
  '../src/data/sweep'
import { ImportError, parseTouchstone, renormalize,
  writeTouchstone } from '../src/data/touchstone'
import type { Trace1 } from '../src/data/touchstone'
import { FIT_GATES } from '../src/kernel/abi'
import { runJob } from '../src/kernel/jobs'
import type { Kernel } from '../src/kernel/host'
import type { CircleFit } from '../src/kernel/physics'
import type { Run } from '../src/model/schema'
import { fitRecord, gateList } from '../src/ui/measure'
import { FIX, fixture, openKernel, oracleBytes, rel } from './load'

type Four = [f: number, Ql: number, Qex: number, Qi: number]
const CH = ['witness', 'device'] as const
const truth = fixture<{ truth: Record<string, Four> }>('refs.json')
  .truth

let k: Kernel
let all: Float64Array
beforeAll(async () => {
  k = await openKernel()
  const b = readFileSync(new URL('sweeps.f64', FIX))
  all = new Float64Array(b.buffer.slice(b.byteOffset,
    b.byteOffset + b.length))
})

const fit = (
  rows: Float64Array, prior: [number, number] | null = null,
  robust = false
): CircleFit => runJob(k, 'fit', { rows, prior, robust })

const four = (z: CircleFit): Four =>
  [z.f0, z.Ql, z.Qex ?? NaN, z.Qi ?? NaN]

// Largest relative error, with the center in linewidths.
function score(z: CircleFit, t: Four): {
  worst: number; center: number
} {
  const v = four(z)
  return {
    worst: Math.max(...v.map((x, i) => rel(x, t[i] as number))),
    center: Math.abs(v[0] - t[0]) / (t[0] / t[1])
  }
}

const textOf = (c: string): string =>
  new TextDecoder().decode(oracleBytes(c + '.s1p'))
const rowsOf = (t: Trace1): Float64Array =>
  selectBand(splitSweeps(t)[0] as ReturnType<typeof splitSweeps>[0],
    null)

// A noisy resonance written without any code of the app.
interface Dip {
  f0: number; Ql: number; Qex: number; tau?: number; noise?: number
  n?: number; span?: number; phi?: number; seed?: number
  more?: (x: number) => [number, number]
}
function dip(d: Dip): Float64Array {
  const n = d.n ?? 801
  const span = (d.span ?? 8) * d.f0 / d.Ql
  const g = new Xorshift(d.seed ?? 5)
  const out = new Float64Array(3 * n)
  const cr = 2 * d.Ql / d.Qex
  const phi = d.phi ?? 0
  for (let i = 0; i < n; i++) {
    const x = 2 * i / (n - 1) - 1
    const f = d.f0 + span * x
    const u = 2 * d.Ql * (f - d.f0) / d.f0
    const c = [cr * Math.cos(phi), cr * Math.sin(phi)] as const
    const q = 1 + u * u
    let a = 1 - (c[0] + c[1] * u) / q
    let b = -(c[1] - c[0] * u) / q
    const m = d.more?.(x) ?? [1, 0]
    const r = a * m[0] - b * m[1]
    b = a * m[1] + b * m[0]
    a = r
    const t = -2 * Math.PI * span * x * (d.tau ?? 12e-9)
    const [co, si] = [Math.cos(t), Math.sin(t)]
    const B = [0.7 * co - 0.4 * si, 0.7 * si + 0.4 * co] as const
    const [e, h] = g.pair()
    out[3 * i] = f
    out[3 * i + 1] = a * B[0] - b * B[1] + (d.noise ?? 2e-4) * e
    out[3 * i + 2] = a * B[1] + b * B[0] + (d.noise ?? 2e-4) * h
  }
  return out
}

describe('Fit', () => {
  for (const c of CH) {
    it('reads the ' + c + ' trace in every format', () => {
      const src = textOf(c)
      const t = parseTouchstone(src)
      expect(t).toMatchObject({ synthetic: true, channel: c,
        R0: 50 })
      expect(t.f.length).toBe(801)
      const pair = (i: number): [number, number, number] =>
        [t.f[i] as number, t.re[i] as number, t.im[i] as number]
      const polar = (i: number): [number, number, number] => {
        const [f, x, y] = pair(i)
        return [f, Math.hypot(x, y), Math.atan2(y, x)]
      }
      const deg = 180 / Math.PI
      const make = (
        head: string, row: (i: number) => (string | number)[],
        sep: string
      ): string => head + '\r\n' + Array.from({ length: 801 },
        (_, i) => row(i).join(sep)).join('\r\n')
      const ma = make('! made by hand\r\n# GHz S MA R 50',
        i => [polar(i)[0] / 1e9, polar(i)[1], polar(i)[2] * deg],
        ' ')
      const db = make('#  MHZ  s  db  r 50', i => [
        polar(i)[0] / 1e6, 20 * Math.log10(polar(i)[1]),
        (polar(i)[2] * deg).toExponential(15).replace('e', 'D')],
      '\t')
      const csv = make('f_Hz,re,im,"bath T, mK"',
        i => [...pair(i), '"15,0"'], ',')
      const pol = make('phase_rad,f_GHz,mag_dB',
        i => [polar(i)[2], polar(i)[0] / 1e9,
          20 * Math.log10(polar(i)[1])], ',')
      const files: Record<string, Trace1> = {
        RI: t, MA: parseTouchstone(ma), DB: parseTouchstone(db),
        CSV: parseCsvTrace(csv), 'polar CSV': parseCsvTrace(pol)
      }
      const want = truth[c] as Four
      for (const [name, x] of Object.entries(files)) {
        const z = fit(rowsOf(x))
        const s = score(z, want)
        console.log(c, name, 'worst error', s.worst, 'center',
          s.center, 'linewidths')
        expect(gateList(z.gates), name).toEqual([])
        expect(s.worst, name).toBeLessThan(0.01)
        expect(s.center, name).toBeLessThan(0.01)
      }
    })

    it('recovers 32 seeds of the ' + c + ' channel', () => {
      const at = c === 'witness' ? 0 : 32
      let worst = 0
      let center = 0
      for (let i = 0; i < 32; i++) {
        const o = (at + i) * 801 * 3
        const z = fit(all.slice(o, o + 801 * 3))
        const s = score(z, truth[c] as Four)
        expect(gateList(z.gates), 'seed ' + i).toEqual([])
        worst = Math.max(worst, s.worst)
        center = Math.max(center, s.center)
      }
      console.log(c, '32 seeds, worst error', worst, 'center',
        center, 'linewidths')
      expect(worst).toBeLessThan(0.01)
      expect(center).toBeLessThan(0.01)
    })
  }

  it('keeps the factor two at critical coupling', () => {
    const z = fit(dip({ f0: 5.5e9, Ql: 2000, Qex: 4000 }))
    expect(rel(z.Qex as number, 4000)).toBeLessThan(0.005)
    expect(rel(z.Qi as number, 4000)).toBeLessThan(0.005)
    expect(rel(z.Cr, 1)).toBeLessThan(0.005)
    expect(rel(1 / (1 / (z.Qex as number) + 1 / (z.Qi as number)),
      z.Ql)).toBeLessThan(1e-9)
  })

  it('reports an error bar that matches the scatter', () => {
    const v: number[] = []
    let said = 0
    for (let i = 0; i < 64; i++) {
      const z = fit(dip({ f0: 5.5e9, Ql: 2000, Qex: 5000,
        noise: 1e-3, seed: 100 + i }))
      v.push(z.f0)
      said += Math.sqrt(z.covOut[0] as number) / 64
    }
    const m = v.reduce((a, b) => a + b, 0) / v.length
    const s = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) /
      (v.length - 1))
    console.log('center scatter', s, 'Hz, reported', said, 'Hz')
    expect(s / said).toBeGreaterThan(0.75)
    expect(s / said).toBeLessThan(1.25)
  })

  const gates = (rows: Float64Array, p?: [number, number]):
    string[] => {
    try {
      return gateList(fit(rows, p ?? null).gates)
    } catch (e) {
      return ['refused: ' + (e as Error).message]
    }
  }

  it('refuses sweeps that cannot identify a circle', () => {
    const good = { f0: 5.5e9, Ql: 2000, Qex: 3000 }
    expect(gates(dip(good))).toEqual([])
    // Less than half of the circle.
    expect(gates(dip({ ...good, span: 0.4 })).length)
      .toBeGreaterThan(0)
    // Three samples per linewidth.
    expect(gates(dip({ ...good, n: 97, span: 16 })))
      .toContain(FIT_GATES[0])
    // Almost no coupling.
    expect(gates(dip({ ...good, Qex: 2e6, noise: 2e-3 })).length)
      .toBeGreaterThan(0)
    // A baseline that follows a 0.3 percent ripple.
    expect(gates(dip({ ...good, more: x => [1 + 0.01 *
      Math.cos(6 * Math.PI * x), 0.01 * Math.sin(6 * Math.PI * x)]
    })).length).toBeGreaterThan(0)
    // A circle larger than a passive port allows.
    expect(gates(dip({ ...good, Qex: 1500 })))
      .toContain(FIT_GATES[5])
    // A strong impedance mismatch.
    expect(gates(dip({ ...good, phi: 0.5 })))
      .toContain(FIT_GATES[6])
  })

  it('sees an ambiguous delay and accepts a prior', () => {
    // Four tenths of a turn of cable phase per sample.
    const d = { f0: 5.5e9, Ql: 300, Qex: 500, n: 161 }
    const step = 2 * 8 * 5.5e9 / 300 / 160
    const tau = 0.4 / step
    const rows = dip({ ...d, tau })
    expect(gates(rows)).toContain(FIT_GATES[11])
    const z = fit(rows, [0.3 / step, 0.45 / step])
    expect(gateList(z.gates)).not.toContain(FIT_GATES[11])
    expect(rel(z.tau, tau)).toBeLessThan(0.01)
    expect(rel(z.Ql, 300)).toBeLessThan(0.01)
    // Past half a turn no prior can tell the turns apart.
    expect(gates(dip({ ...d, tau: 0.6 / step }),
      [0.5 / step, 0.7 / step])).toEqual(
      [expect.stringMatching(/refused: .*insufficient/)])
  })

  it('flags a second pole and a spike', () => {
    const base = { f0: 5.5e9, Ql: 2000, Qex: 3000 }
    const two = dip({ ...base, more: x => {
      const u = 2 * 8 * x - 8
      const q = 1 + u * u
      return [1 - 0.4 / q, 0.4 * u / q]
    } })
    const run = { id: 'r', hash: 'h', origin: 'imported',
      channel: 'device' } as unknown as Run
    const r = fitRecord('f', run, fit(two), two)
    expect(r.good).toBe(false)
    expect(r.gates).toContain(
      'More than one resonance in this band')
    const hit = dip(base)
    hit[3 * 520 + 1] = (hit[3 * 520 + 1] as number) + 0.05
    expect(gates(hit)).toContain(FIT_GATES[9])
    // The robust option still lands on the resonance.
    const z = fit(hit, null, true)
    expect(rel(z.Qi as number, 6000)).toBeLessThan(0.01)
  })

  it('gives a bound when the loss is not resolved', () => {
    const rows = dip({ f0: 5.5e9, Ql: 999.9, Qex: 1000,
      noise: 1e-3 })
    const run = { id: 'r', hash: 'h', origin: 'imported',
      channel: 'device' } as unknown as Run
    const r = fitRecord('f', run, fit(rows), rows)
    expect(r.Qi).toBeNull()
    expect(r.QiLower).toBeGreaterThan(5000)
  })

  it('refuses magnitude-only, sparse and torn files', () => {
    expect(() => parseCsvTrace('f_Hz,mag_dB\n1,2\n'))
      .toThrow(/Magnitude alone/)
    const t = parseTouchstone(textOf('device'))
    const cut = (n: number): Trace1 => ({ ...t,
      f: t.f.slice(0, n), re: t.re.slice(0, n),
      im: t.im.slice(0, n) })
    expect(() => rowsOf(cut(80))).toThrow(/81 samples/)
    expect(rowsOf(cut(81)).length).toBe(243)
    const twice = { ...t, f: Float64Array.from([1, 1, 2]) }
    expect(() => splitSweeps(twice)).toThrow(/repeats/)
  })

  it('names the line of every bad Touchstone file', () => {
    const bad: [string, RegExp][] = [
      ['', /No samples/],
      ['1 2 3\n', /Line 1: data before/],
      ['# Hz S RI R 50\n1 2\n', /Line 2: a one-port row/],
      ['# Hz S RI R 50\n1 2 3 4 5 6 7 8 9\n', /Line 2/],
      ['# Hz S RI R 50\n1 x 3\n', /Line 2: expected a number/],
      ['# Hz S RI R 50\n1 NaN 3\n', /Line 2: expected a number/],
      ['# Hz S RI R 50\n1 1e999 3\n', /Line 2: .*out of range/],
      ['# Hz Z RI R 50\n', /Line 1: only S/],
      ['# Hz S RI R 0\n', /Line 1: R must be positive/],
      ['# Hz S RI Q 50\n', /Line 1: unknown option Q/],
      ['# Hz S RI\n# GHz S RI\n', /Line 2: a second option/],
      ['# Hz S MA\n1 -1 0\n', /Line 2: a magnitude is negative/],
      ['[Version] 2.0\n', /Line 1: Touchstone 2/]
    ]
    for (const [s, why] of bad) {
      expect(() => parseTouchstone(s), s).toThrow(why)
      expect(() => parseTouchstone(s), s).toThrow(ImportError)
    }
    // Defaults are GHz, MA and 50 ohm.
    const d = parseTouchstone('#\n5 1 180 ! note\n\n6 1 0\n')
    expect([...d.f]).toEqual([5e9, 6e9])
    expect(d.re[0]).toBeCloseTo(-1, 15)
    expect(d.R0).toBe(50)
  })

  it('names the line of every bad CSV file', () => {
    expect(parseCsv('a,"b ""c"",\nd"\r\n1,2\r3,4')).toEqual([
      ['a', 'b "c",\nd'], ['1', '2'], ['3', '4']])
    const bad: [string, RegExp][] = [
      ['', /empty/], ['f_Hz,re,im\n', /No samples/],
      ['f_Hz,re,im\n1,2\n', /Line 2: has 2 fields/],
      ['f_Hz,re,im\n1,2,"3\n', /open quote/],
      ['f_Hz,re,im\n1,2,x"3"\n', /quote inside/],
      ['f_Hz,re,im\n1,2,=1+1\n', /Line 2: expected a number/],
      ['f_Hz;re;im\n1;2;3\n', /Semicolons/],
      ['a,b,c\n1,2,3\n', /Name the columns/],
      ['1,2,3\n4,5,6\n', /Name the columns/]
    ]
    for (const [s, why] of bad) {
      expect(() => parseCsvTrace(s), s).toThrow(why)
    }
    const m = parseCsvTrace('1,0,90\n2,0,0\n', { f: 0, a: 1, b: 2,
      fScale: 1e9, format: 'DB', angle: 'deg' })
    expect([...m.f]).toEqual([1e9, 2e9])
    expect(m.im[0]).toBeCloseTo(1, 15)
    // A spreadsheet must not run what a field says.
    expect(csvCell('=HYPERLINK("x")'))
      .toBe('"\'=HYPERLINK(""x"")"')
    expect(csvTable([['a', 1, null], ['b,c', 2.5, '-3']]))
      .toBe('a,1,\n"b,c",2.5,\'-3\n')
  })

  it('splits a there-and-back sweep and averages on request',
    () => {
      const t = parseTouchstone(textOf('device'))
      const n = t.f.length
      const back = (a: Float64Array): Float64Array =>
        Float64Array.from([...a, ...[...a].reverse().slice(1)])
      const both = { ...t, f: back(t.f), re: back(t.re),
        im: back(t.im) }
      const s = splitSweeps(both)
      expect(s.map(x => x.reversed)).toEqual([false, true])
      expect(s.map(x => x.index.length)).toEqual([n, n - 1])
      expect(s[1]?.index[0]).toBe(2 * n - 2)
      expect(rel(fit(selectBand(s[1] as (typeof s)[0], null)).Ql,
        (truth['device'] as Four)[1])).toBeLessThan(0.01)
      const m = averageRepeats(both)
      expect(m.f.length).toBe(n)
      expect(m.notes.join()).toMatch(/averaged/)
    })

  it('writes what it reads and converts the reference', () => {
    const t = parseTouchstone(textOf('witness'))
    const s = writeTouchstone(t, ['QUILLSIM=1 CHANNEL=witness',
      'RUN=w1', 'caf\u00e9'])
    const u = parseTouchstone(s)
    expect([...u.re]).toEqual([...t.re])
    expect(u).toMatchObject({ synthetic: true, channel: 'witness',
      runId: 'w1' })
    expect(/^[\x09\x0a\x20-\x7e]*$/.test(s)).toBe(true)
    // S = 0 at 75 ohm is 0.2 at 50 ohm, and back again.
    const z = { ...t, f: Float64Array.of(1), re: Float64Array.of(0),
      im: Float64Array.of(0), R0: 75 }
    const at50 = renormalize(z, 50)
    expect(at50.re[0]).toBeCloseTo(0.2, 15)
    expect(renormalize(at50, 75).re[0]).toBeCloseTo(0, 15)
  })
})
