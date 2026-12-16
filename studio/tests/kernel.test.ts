// The numerical kernel against independent references.
import { beforeAll, describe, expect, it } from 'vitest'
import * as A from '../src/kernel/abi'
import { Kernel, KernelError, TRAP, wasmBytes } from
  '../src/kernel/host'
import { LayoutError, readReply, writeJob } from
  '../src/kernel/pack'
import type { Numbers } from '../src/kernel/pack'
import * as P from '../src/kernel/physics'
import { COUPLERS } from '../src/layout/cells'
import { preset } from '../src/model/presets'
import { study } from '../src/model/derive'
import { abcd, abs, sub } from './complex'
import { fixture, openKernel, oracle, rel } from './load'

declare const __WASM_B64__: string

const PI = Math.PI
const HBAR = 6.62607015e-34 / (2 * PI)
const KB = 1.380649e-23
const PHIB = 6.62607015e-34 / (4 * PI * 1.602176634e-19)

interface Golden {
  line: Record<string, number>
  passive: {
    LJ_H: number; length_m: number; f_Hz: number; QL: number
    'S11_0.0002': [number, number]; S11_50: [number, number]
  }
  goppl_halfwave_Hz: number
  chain: number[]
  zaman_D6_L_H: number
  zaman_sheet_pH: number
  butseraen_QL_Qex_Qi: [number, number, number]
  budget_x0p4: number
  weak_eff: number
  threshold_eff: number
  rc_limit_50ohm_ohms: number
}
interface Bench {
  DUT: Record<string, number>; witness: Record<string, number>
}
interface Refs {
  ellipk: [number, number][]
  squeezing: [number, number, number][]
}

let k: Kernel
// Raw jobs count on their own, so they get their own instance.
let r: Kernel
let seq = 9000
const g = oracle<Golden>('golden.json')
const b = oracle<Bench>('bench.json')
const refs = fixture<Refs>('refs.json')
const Q = { W: 12e-6, S: 6e-6, Hs: 500e-6, t: 200e-9, er: 11.7,
  Lc: 0.2e-12, Lg: 0.2e-12 }

beforeAll(async () => {
  k = await openKernel()
  r = await openKernel()
})

function bench(): { line: P.Line; load: P.Load } {
  const c = P.cpw(k, Q)
  const j = P.cpr(k, { I1: 2e-6, I2: 0, delta: 0, Ib: 0,
    CJ: 20e-15 })
  return {
    line: {
      Z: c.Z, v: c.v, alpha: 2 * PI * 5.5e9 / (2 * c.v * 1e5),
      l: g.passive.length_m, R0: 50, Lbond: 0.5e-9, Cc: 26.4e-15
    },
    load: { ...P.NO_LOAD, Rc: 0.0002, Llead: 100e-12, LJ: j.LJ,
      CJ: 20e-15, Gp: 1e-7, D2: j.D2, D3: j.D3 }
  }
}

// One valid job for every operation.
function jobs(): [Numbers[], number[]][] {
  const { line: t, load: q } = bench()
  const L = [t.Z, t.v, t.alpha, t.l, t.R0, t.Lbond, t.Cc]
  const D = [q.Rc, q.Llead, q.LJ, q.CJ, q.Gp, q.D2, q.D3, 0, 0, 0,
    0, 0]
  const pump = [1e8, 1e8, 9.5e7, 9.5e7, 0, 0, 3e7, 0, 0]
  const rows: number[] = []
  for (let i = 0; i < 401; i++) {
    const x = (i - 200) / 12
    const d = 1 + x * x
    rows.push(5e9 + i * 1e6, 1 - 1.8 / d, 1.8 * x / d)
  }
  const n = 21
  return [
    [[[12e-6, 6e-6, 5e-4, 2e-7, 11.7, 2e-13, 2e-13, 0]], [1]],
    [[[2e-6, 1e-7, 1, 0, 2e-14, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0]],
      [1, 1]],
    [[[6e-5, 3e-6, 1e-7, 2e-13], [0, 0]], [1]],
    [[L, D, [1, 0], [5.5e9, 0, 0, 0]], [1, 1]],
    [[L, D, [1], [5.4e9, 5.5e9, 5.6e9]], [3]],
    [[pump, [0, 1e6]], [2]],
    [[pump, [3.4e10, 0, -4e5, 0, 0, 0], [0]], [1, 1]],
    [[[5.5e9, 300, 1e-3, 1], [4, 20, 0.1, 20]], [2]],
    [[[0, 0, -8e4, 8e4, 90, 0, 8e4, 8e4, 90, 90, 8e4, -8e4, 0, 90,
      -8e4, -8e4], [4, 4], [0.5, 10]], [1, 1, 1, 1]],
    [[[0, 0, 500, n, n, 1, 1, 19, 19], new Uint8Array(n * n),
      new Uint8Array(n * n), [4096, 0]], [n * n, 1, 1]],
    [[[0, 0, 40000, 0, 40000, 40000], [3000, 5, 0]], [12, 1]],
    [[[0, 0, 10, 0, 0, 5, 10, 5, 3]], [1, 1]],
    [[rows, [0, 0], [0, 0]], [1, 1, 1, 401, 1]],
    [[[0.5]], [1]]
  ]
}

describe('ABI', () => {
  it('matches the fourteen layouts of chapter 7', () => {
    const want = [
      ['8', '9'], ['11 4u', '10 3u'], ['4 2', '3'],
      ['7 12 2u 4', '15 4u'], ['7 12 1u 1', '2'], ['9 1', '8'],
      ['9 6 1u', '5 2u'], ['4 2', '3'], ['4 2 2', '9 9 3 1'],
      ['9i 1b 1b 2u', '2i 1 2u'], ['2i 3i', '2i 1'],
      ['9i', '2u 1'], ['3 2 2u', '15 64 36 2 1u'], ['1', '1']
    ]
    const mark = { f64: '', i32: 'i', u32: 'u', u8: 'b' }
    const text = (d: readonly A.Desc[]): string =>
      d.map(x => x.cols.length + mark[x.type]).join(' ')
    expect(A.OPS.map(o => [text(o.in), text(o.out)]))
      .toEqual(want)
    expect(A.OPS.map(o => o.code))
      .toEqual(Array.from({ length: 14 }, (_, i) => i + 1))
  })

  it('reads a buffer built by hand', () => {
    const base = r.x.base()
    const v = new DataView(r.x.memory.buffer)
    for (let i = 0; i < 1024; i++) v.setUint8(base + i, 0)
    const head: [number, number][] = [
      [0, 0x514c4c31], [1, 1], [2, 14], [3, 4242], [8, 1024],
      [9, 2], [10, 8], [11, 1], [40, 4194304], [41, 2], [42, 8],
      [43, 1]
    ]
    for (const [i, x] of head) v.setUint32(base + 4 * i, x, true)
    v.setFloat64(base + 1024, 0, true)
    v.setFloat64(base + 1032, 0.5, true)
    expect(r.x.abi()).toBe(1)
    expect(base % 16).toBe(0)
    expect(base).toBeLessThanOrEqual(65536)
    expect(r.x.run(14)).toBe(0)
    expect(v.getUint32(base + 16, true)).toBe(0)
    expect(v.getUint32(base + 28, true)).toBe(1)
    expect(v.getUint32(base + 4 * 41, true)).toBe(2)
    expect(v.getFloat64(base + 4194304, true))
      .toBeCloseTo(PI / 2, 13)
    expect(v.getFloat64(base + 4194312, true))
      .toBeCloseTo(1.685750354812596, 13)
  })

  const run = (
    op: number, edit: (w: (i: number, x: number) => void,
      get: (i: number) => number) => void
  ): { status: number; valid: number } => {
    const [inputs, cap] = jobs()[op - 1] as [Numbers[], number[]]
    const base = r.x.base()
    writeJob(r.x.memory.buffer, base, op, ++seq, inputs, cap)
    const v = new DataView(r.x.memory.buffer, base)
    edit((i, x) => v.setUint32(4 * i, x, true),
      i => v.getUint32(4 * i, true))
    const status = r.x.run(op)
    return { status, valid: v.getUint32(28, true) }
  }

  it('accepts one valid job per operation', () => {
    for (let op = 1; op <= 14; op++) {
      const s = run(op, () => undefined).status
      expect([0, 10], 'op ' + op).toContain(s)
    }
  })

  it('rejects every damaged descriptor before writing', () => {
    let n = 0
    for (let op = 1; op <= 14; op++) {
      const o = A.OPS[op - 1] as A.OpSpec
      const slots = [
        ...o.in.map((_, i) => 8 + 4 * i),
        ...o.out.map((_, i) => 40 + 4 * i)
      ]
      for (const s of slots) {
        const input = s < 40
        const bad: [string, number, number][] = [
          ['misaligned', s, input ? 1028 : 4194308],
          ['overflow', s + 1, 0xffffffff],
          ['zero rows', s + 1, 0],
          ['stride', s + 2, 20],
          ['type', s + 3, 9],
          ['window', s, input ? 4194304 : 1024],
          ['far away', s, 0xfffffff8]
        ]
        for (const [name, i, x] of bad) {
          const q = run(op, w => w(i, x))
          const tag = 'op ' + op + ' slot ' + s + ' ' + name
          expect([1, 6], tag).toContain(q.status)
          expect(q.valid, tag).toBe(0)
          n++
        }
      }
      for (const [i, x] of [[0, 1], [1, 2], [2, 15], [39, 1],
        [63, 1]] as const) {
        expect(run(op, w => w(i, x)).status, 'op ' + op +
          ' header ' + i).toBe(1)
        n++
      }
    }
    console.log('damaged headers refused', n)
  })

  it('rejects aliased outputs and unknown operations', () => {
    expect(run(2, (w, get) => w(44, get(40))).status).toBe(1)
    expect(run(13, (w, get) => w(48, get(44) + 8)).status).toBe(1)
    expect(r.x.run(0)).toBe(1)
    expect(r.x.run(15)).toBe(1)
  })

  it('rejects NaN and infinity in every real input', () => {
    for (let op = 1; op <= 14; op++) {
      const o = A.OPS[op - 1] as A.OpSpec
      for (const [i, d] of o.in.entries()) {
        if (d.type !== 'f64') continue
        for (const x of [NaN, Infinity]) {
          const [inputs, cap] = jobs()[op - 1] as
            [Numbers[], number[]]
          const all = inputs.map(q => Array.from(q))
          const row = all[i] as number[]
          row[row.length - 1] = x
          const r = k.call(op, all, cap)
          expect([1, 2], 'op ' + op + ' input ' + i)
            .toContain(r.status)
          expect(r.out.every(q => q === null)).toBe(true)
        }
      }
    }
  })

  it('rejects invalid options', () => {
    const bad: [number, number, number][] = [
      [2, 1, 2], [4, 2, 9], [5, 2, 4], [7, 2, 3], [13, 2, 2]
    ]
    for (const [op, i, x] of bad) {
      const [inputs, cap] = jobs()[op - 1] as [Numbers[], number[]]
      const all = inputs.map(q => Array.from(q))
      ;(all[i] as number[])[0] = x
      expect([1, 2], 'op ' + op)
        .toContain(k.call(op, all, cap).status)
    }
  })

  it('refuses a stale job and a stale reply', () => {
    expect(run(14, () => undefined).status).toBe(0)
    expect(run(14, w => w(3, seq - 1)).status).toBe(1)
    expect(run(14, w => w(3, 0)).status).toBe(1)
    const base = r.x.base()
    const mem = r.x.memory.buffer
    const p = writeJob(mem, base, 14, ++seq, [[0.5]], [1])
    expect(r.x.run(14)).toBe(0)
    expect(() => readReply(mem, base, 14, seq + 1, p))
      .toThrow(LayoutError)
    expect(readReply(mem, base, 14, seq, p).status).toBe(0)
    // The same number again is a replay, not a new job.
    expect(r.x.run(14)).toBe(1)
  })

  it('checks shapes before packing', () => {
    expect(() => k.call(14, [[]], [1])).toThrow(LayoutError)
    expect(() => k.call(1, [[1, 2, 3]], [1])).toThrow(LayoutError)
    expect(() => k.call(14, [[0.5]], [9e6])).toThrow(LayoutError)
  })

  it('recovers from a trap with a new instance', async () => {
    const t = await Kernel.open(wasmBytes(__WASM_B64__))
    const x = t.x
    t.x = { memory: x.memory, abi: () => x.abi(),
      base: () => x.base(),
      run: () => { throw new WebAssembly.RuntimeError('trap') } }
    let e: unknown
    try { P.agmK(t, [0.5]) } catch (y) { e = y }
    expect(e).toBeInstanceOf(KernelError)
    expect((e as KernelError).status).toBe(TRAP)
    expect(t.restarts).toBe(1)
    expect(P.agmK(t, [0.5])[0]).toBe(P.agmK(k, [0.5])[0])
  })

  it('keeps its memory and bounds over 10000 solves', () => {
    const { line, load } = bench()
    const mem = k.x.memory.buffer
    const base = k.x.base()
    const bytes = new Uint8Array(mem)
    const end = base + A.SCRATCH_HI
    bytes.fill(0xa5, end)
    const all = jobs()
    const first = P.analyze(k, line, load, 1, 5.5e9)
    for (let i = 0; i < 10000; i++) {
      if (i % 100 === 0) {
        const op = i / 100 % 14 + 1
        const [inputs, cap] = all[op - 1] as [Numbers[], number[]]
        k.call(op, inputs, cap)
      } else P.reflection(k, line, load, 1, [5.5e9])
    }
    expect(P.analyze(k, line, load, 1, 5.5e9)).toEqual(first)
    expect(k.x.memory.buffer).toBe(mem)
    expect(mem.byteLength).toBe(33554432)
    expect(bytes.subarray(end).every(q => q === 0xa5)).toBe(true)
  })
})

describe('AGM and CPW', () => {
  it('gives K(0), K(0.5) and refuses K(1)', () => {
    const r = P.agmK(k, [0, 0.5])
    expect(Math.abs((r[0] as number) - PI / 2)).toBeLessThan(2e-14)
    expect(Math.abs((r[1] as number) - 1.685750354812596))
      .toBeLessThan(2e-14)
    expect(() => P.agmK(k, [1])).toThrow(KernelError)
    expect(() => P.agmK(k, [-0.1])).toThrow(KernelError)
  })

  it('follows SciPy through 1 - 1e-10', () => {
    const r = P.agmK(k, refs.ellipk.map(x => x[0]))
    let worst = 0
    for (const [i, x] of refs.ellipk.entries()) {
      worst = Math.max(worst, rel(r[i] as number, x[1]))
    }
    console.log('K grid, worst relative error', worst)
    expect(worst).toBeLessThan(1e-13)
  })

  it('matches the reference line', () => {
    const c = P.cpw(k, Q)
    const ref = (n: string): number => g.line[n] as number
    const pairs: [number, number][] = [
      [c.ee, ref('ee')], [c.C, ref('C_F_m')],
      [c.Lm, ref('Lm_H_m')], [c.gc + c.gg, ref('g_m_inv')],
      [c.Lm + c.Lk, ref('L_H_m')], [c.Z, ref('Z_ohm')],
      [c.v, ref('v')]
    ]
    const worst = Math.max(...pairs.map(p => rel(p[0], p[1])))
    console.log('CPW, worst relative error', worst)
    expect(worst).toBeLessThan(1e-9)
  })

  it('slows the wave with more sheet inductance', () => {
    let last = Infinity
    for (const L of [0, 0.05, 0.2, 1, 4, 20]) {
      const c = P.cpw(k, { ...Q, Lc: L * 1e-12, Lg: L * 1e-12 })
      expect(c.v).toBeLessThan(last)
      last = c.v
    }
  })

  it('approaches (1 + er)/2 on a thick wafer', () => {
    const c = P.cpw(k, { ...Q, Hs: 0.01 })
    expect(c.ee).toBeCloseTo((1 + 11.7) / 2, 4)
  })

  it('flags a cross section outside its approximation', () => {
    const c = P.cpw(k, { ...Q, W: 30e-6, S: 2e-6 })
    expect(c.warnings & A.WARN.extrapolated).toBeTruthy()
    expect(() => P.cpw(k, { ...Q, S: 0 })).toThrow(KernelError)
  })
})

describe('GO', () => {
  const G = { W: 10e-6, S: 6.6e-6, Hs: 500e-6, t: 200e-9, er: 11.7,
    Lc: 0, Lg: 0, ee: 5.05 }

  it('predicts the 14.220 mm half wave', () => {
    const c = P.cpw(k, G)
    const f = c.v / (2 * 14.22e-3)
    expect(rel(f, g.goppl_halfwave_Hz)).toBeLessThan(1e-12)
    expect(rel(f, 4.690784e9)).toBeLessThan(1e-6)
    expect(rel(f, 4.6846e9)).toBeLessThan(0.002)
  })

  it('keeps the ideal 58.097 ohm apart from the paper', () => {
    const c = P.cpw(k, G)
    expect(c.Z).toBeCloseTo(58.097382287756, 9)
    // The paper states 59.7 ohm.  The gap stays visible.
    expect(rel(c.Z, 59.7)).toBeGreaterThan(0.02)
  })

  // GO p. 4 Table II, devices A to L, as fF, GHz and QL.
  const TABLE: [number, number, number][] = [
    [56.4, 2.2678, 370], [48.6, 2.2763, 490], [42.9, 2.2848, 750],
    [35.4, 2.2943, 1100], [26.4, 2.3086, 1700],
    [18, 2.3164, 3900], [11.3, 2.3259, 9800], [3.98, 2.3343, 75000],
    [0.44, 2.343, 2e5], [0.38, 2.3448, 2e5], [0.32, 2.3459, 2.3e5],
    [0.24, 2.3464, 2.3e5]
  ]

  it('carries the published coupler values', () => {
    const own = COUPLERS.map(c => c.Cc_F * 1e15)
      .sort((x, y) => y - x)
    for (const [i, r] of TABLE.entries()) {
      expect(own[i]).toBeCloseTo(r[0], 9)
    }
  })

  it('adds both ports of the half wave', () => {
    // 2.3e5 is the paper's internal Q at weak coupling.
    const c = P.cpw(k, G)
    for (const [cc, f, Q0] of TABLE.slice(0, 7)) {
      const line: P.Line = { Z: c.Z, v: c.v, alpha: 0,
        l: 28.449e-3, R0: 50, Lbond: 0, Cc: cc * 1e-15 }
      const m = P.analyze(k, line, P.NO_LOAD, 3, f * 1e9)
      const one = m.Qex as number
      const two = 1 / (2 / one + 1 / 2.3e5)
      const single = 1 / (1 / one + 1 / 2.3e5)
      console.log('GO', cc, 'fF, QL', two.toFixed(0), 'paper', Q0)
      expect(rel(two, Q0), cc + ' fF').toBeLessThan(0.3)
      // One port alone misses by about a factor of two.
      expect(single / Q0).toBeGreaterThan(1.5)
    }
  })
})

describe('Z', () => {
  it('turns the D6 shift into 0.27115 nH', () => {
    // Ideal quarter wave, control at 5.34 GHz, device at 4.79 GHz.
    const line: P.Line = { Z: 50, v: 1.2e8, alpha: 0,
      l: 1.2e8 / (4 * 5.34e9), R0: 50, Lbond: 0, Cc: 1e-17 }
    let lo = 1e-10
    let hi = 4e-10
    for (let i = 0; i < 60; i++) {
      const L = (lo + hi) / 2
      const m = P.analyze(k, line, { ...P.NO_LOAD, Lstrip: L }, 2,
        4.79e9)
      if (m.f0 > 4.79e9) lo = L
      else hi = L
    }
    console.log('Zaman D6 terminal inductance', lo * 1e9, 'nH')
    expect(rel(lo, g.zaman_D6_L_H)).toBeLessThan(1e-4)
    expect(rel(lo, 0.274e-9)).toBeLessThan(0.02)
  })

  it('keeps the published sheet value and records', () => {
    expect(274 * 3.9 / 8.6).toBeCloseTo(g.zaman_sheet_pH, 9)
    const p = preset('mit', 'x')
    expect(p.device.kind).toBe('strip')
    expect(p.device.I1_A).toBeNull()
    expect(study(p, k).pump.p1_W).toBeNull()
  })
})

describe('A', () => {
  it('gives 151.04 uohm when all loss sits in the contact', () => {
    expect(PI * 50 / (4 * 260000) * 1e6)
      .toBeCloseTo(g.rc_limit_50ohm_ohms * 1e6, 9)
    expect(g.rc_limit_50ohm_ohms * 1e6).toBeCloseTo(151.04, 2)
  })

  const quarter: P.Line = { Z: 50, v: 1.2e8, alpha: 0,
    l: 1.2e8 / (4 * 5.5e9), R0: 50, Lbond: 0, Cc: 1e-17 }
  const tail = (Rc: number): P.Load =>
    ({ ...P.NO_LOAD, Rc, Lstrip: 1e-16 })

  it('converges to the weak-loss slope', () => {
    const slope = 4 / (PI * 50)
    const gap: number[] = []
    for (const r of [1, 0.1, 0.01]) {
      const m = P.analyze(k, quarter, tail(r), 2, 5.5e9)
      gap.push(Math.abs(1 / (m.Qi as number) / (slope * r) - 1))
    }
    console.log('distance from the weak-loss slope', gap)
    expect(gap[0]).toBeLessThan(1e-3)
    expect(gap[1] as number).toBeLessThan(gap[0] as number)
    expect(gap[2]).toBeLessThan(1e-5)
  })

  it('finds no cavity behind a matched contact', () => {
    expect(() => P.analyze(k, quarter, tail(50), 2, 5.5e9))
      .toThrow(KernelError)
    const s = P.reflection(k, quarter, tail(50), 2, [5.4e9, 5.6e9])
    expect(s.every(Number.isFinite)).toBe(true)
  })
})

describe('B', () => {
  const ke = 2 * PI * 22e6
  const ki = 2 * PI * 1.9e6

  it('reproduces the measured rates', () => {
    const w = 2 * PI * 5.849e9
    const q = [w / (ke + ki), w / ke, w / ki]
    for (const [i, x] of q.entries()) {
      expect(rel(x, g.butseraen_QL_Qex_Qi[i] as number))
        .toBeLessThan(1e-6)
    }
  })

  it('computes the three budget values', () => {
    const at = (x: number): P.Budget =>
      P.vacuumBudget(ke, ki, x * (ke + ki)) as P.Budget
    expect(rel(at(0).eta, g.weak_eff)).toBeLessThan(1e-12)
    expect(rel(at(0.4).ratio, g.budget_x0p4)).toBeLessThan(1e-12)
    expect(rel(at(0.4).atThreshold, g.threshold_eff))
      .toBeLessThan(1e-12)
  })

  it('never models the published compression', () => {
    const s = study(preset('grenoble', 'x'), k)
    expect(s.device.mode).toBeNull()
    expect(s.pump.p1_W).toBeNull()
  })
})

describe('Circuit', () => {
  it('refuses a coupling too weak to resolve', () => {
    // One attofarad means a Q near 3e11, beyond double precision.
    const t: P.Line = { Z: 50, v: 1.2e8, alpha: 0,
      l: 1.2e8 / (4 * 5.34e9), R0: 50, Lbond: 0, Cc: 1e-18 }
    expect(() => P.analyze(k, t, P.NO_LOAD, 0, 5.34e9))
      .toThrow(KernelError)
  })

  it('matches both golden reflections', () => {
    const { line, load } = bench()
    for (const r of [0.0002, 50] as const) {
      const s = P.reflection(k, line, { ...load, Rc: r }, 1, [5.5e9])
      const want = g.passive[r === 50 ? 'S11_50' : 'S11_0.0002']
      const d = abs(sub([s[0] as number, s[1] as number], want))
      console.log('S11 at', r, 'ohm, absolute error', d)
      expect(d).toBeLessThan(1e-8)
    }
  })

  it('finds the golden pole', () => {
    const { line, load } = bench()
    const m = P.analyze(k, line, load, 1, 5.5e9)
    console.log('pole error', m.f0 - g.passive.f_Hz, 'Hz, QL error',
      rel(m.Ql, g.passive.QL))
    expect(Math.abs(m.f0 - g.passive.f_Hz)).toBeLessThan(1)
    expect(rel(m.Ql, g.passive.QL)).toBeLessThan(1e-5)
  })

  it('agrees with cascaded matrices over 2 to 9 GHz', () => {
    const { line, load } = bench()
    const f = Array.from({ length: 701 }, (_, i) => 2e9 + i * 1e7)
    for (const Rc of [0, 0.0002, 5, 50, 5000]) {
      const q = { ...load, Rc }
      const s = P.reflection(k, line, q, 1, f)
      let worst = 0
      let top = 0
      for (const [i, x] of f.entries()) {
        const z: [number, number] =
          [s[2 * i] as number, s[2 * i + 1] as number]
        worst = Math.max(worst, abs(sub(z, abcd(line, q, x))))
        top = Math.max(top, abs(z))
      }
      expect(worst).toBeLessThan(1e-8)
      expect(top).toBeLessThanOrEqual(1 + 1e-10)
    }
  })

  it('reproduces the fabricated pair of bench.json', () => {
    const { line, load } = bench()
    const d = P.synthesize(k, line, load, 1, 5.5e9, 1596.7e-6,
      1e-2, 0.2e-6)
    const D = b.DUT
    expect(d.l * 1e6).toBeCloseTo(D['length_um'] as number, 6)
    const pairs: [number, string][] = [
      [d.f0, 'f_Hz'], [d.ke / 2 / PI, 'kex_Hz'],
      [d.ki / 2 / PI, 'kint_Hz'], [d.p, 'p'],
      [d.phiZpf, 'phi_zpf'], [(d.K as number) / 2 / PI, 'K_Hz']
    ]
    const worst = Math.max(...pairs.map(([x, n]) =>
      rel(x, D[n] as number)))
    console.log('device mode, worst relative error', worst)
    expect(worst).toBeLessThan(1e-6)
    const w = P.analyze(k, { ...line, l: d.l, Cc: 3.98e-15 },
      P.NO_LOAD, 0, 5.5e9)
    expect(rel(w.f0, b.witness['f_Hz'] as number))
      .toBeLessThan(1e-9)
    expect(rel(w.ke / 2 / PI, b.witness['kex_Hz'] as number))
      .toBeLessThan(1e-6)
  })

  it('closes the loss partition', () => {
    const { line, load } = bench()
    for (const Rc of [0.0002, 0.05, 0.5]) {
      const m = P.analyze(k, line, { ...load, Rc }, 1, 5.5e9)
      expect(rel(m.ke + m.ki, m.kappa)).toBeLessThan(1e-12)
      expect(rel(1 / (1 / (m.Qex as number) + 1 /
        (m.Qi as number)), m.Ql)).toBeLessThan(1e-12)
      expect(m.kc).toBeLessThan(m.ki)
    }
  })

  it('handles short, open, plasma and heavy loss', () => {
    const { line, load } = bench()
    const f = line.v / (4 * line.l)
    const s = P.reflection(k, { ...line, alpha: 0 }, P.NO_LOAD, 0,
      [f])
    expect(Math.hypot(s[0] as number, s[1] as number))
      .toBeCloseTo(1, 12)
    const open = P.analyze(k, { ...line, l: 2 * line.l },
      P.NO_LOAD, 3, 6e9)
    expect(open.f0).toBeGreaterThan(5e9)
    // A junction plasma frequency beside the mode.
    expect(() => P.analyze(k, line, { ...load, CJ: 5e-12 }, 1,
      5.5e9)).toThrow(KernelError)
    const lossy = { ...line, alpha: 400 }
    expect(() => P.analyze(k, lossy, load, 1, 5.5e9))
      .toThrow(KernelError)
    const r = P.reflection(k, lossy, load, 1, [5.5e9])
    expect(Math.hypot(r[0] as number, r[1] as number))
      .toBeLessThanOrEqual(1 + 1e-10)
  })
})

describe('CPR and pump', () => {
  it('recovers the sinusoidal junction', () => {
    const j = P.cpr(k, { I1: 2e-6, I2: 0, delta: 0, Ib: 0,
      CJ: 20e-15 })
    expect(rel(j.LJ, PHIB / 2e-6)).toBeLessThan(1e-12)
    expect(rel(j.LJ, g.passive.LJ_H)).toBeLessThan(1e-12)
    expect(Math.abs(j.phi0)).toBeLessThan(1e-12)
    expect(Math.abs(j.D2)).toBeLessThan(1e-18)
    expect(rel(j.D3, -2e-6)).toBeLessThan(1e-12)
    const { line, load } = bench()
    const m = P.analyze(k, line, load, 1, 5.5e9)
    expect(Math.abs(m.g3)).toBeLessThan(1e-3)
    expect(m.K as number).toBeLessThan(0)
  })

  it('finds asymmetric critical currents', () => {
    const I = (p: number): number => 2e-6 * Math.sin(p) +
      0.6e-6 * Math.sin(2 * p + PI / 3)
    let hi = -Infinity
    let lo = Infinity
    for (let i = 0; i < 200000; i++) {
      const x = I(2 * PI * i / 200000)
      hi = Math.max(hi, x)
      lo = Math.min(lo, x)
    }
    const j = P.cpr(k, { I1: 2e-6, I2: 0.6e-6, delta: PI / 3,
      Ib: 0, CJ: 20e-15 })
    expect(rel(j.IcPlus, hi)).toBeLessThan(1e-8)
    expect(rel(j.IcMinus, lo)).toBeLessThan(1e-8)
    expect(Math.abs(j.IcPlus + j.IcMinus)).toBeGreaterThan(1e-8)
    expect(Math.abs(I(j.phi0))).toBeLessThan(1e-17)
    const d = (I(j.phi0 + 1e-6) - I(j.phi0 - 1e-6)) / 2e-6
    expect(rel(j.D1, d)).toBeLessThan(1e-7)
    expect(j.D1).toBeGreaterThan(0)
  })

  it('stops when the bias leaves the branch', () => {
    const c = { I1: 2e-6, I2: 0, delta: 0, CJ: 20e-15 }
    const j = P.cpr(k, { ...c, Ib: 1.9e-6 })
    expect(Math.sin(j.phi0)).toBeCloseTo(0.95, 10)
    expect(() => P.cpr(k, { ...c, Ib: 2.1e-6 }))
      .toThrow(KernelError)
  })

  it('applies signed flux factors and their zero', () => {
    const F0 = 6.62607015e-34 / (2 * 1.602176634e-19)
    const c = { I1: 2e-6, I2: 0.2e-6, delta: 0, Ib: 0, CJ: 20e-15 }
    const sinc = (x: number): number => Math.sin(x) / x
    const n = P.cpr(k, { ...c, flux: 0.3 * F0 })
    const D1 = 2e-6 * sinc(0.3 * PI) +
      2 * 0.2e-6 * sinc(0.6 * PI)
    expect(rel(n.D1, D1)).toBeLessThan(1e-10)
    const tiny = P.cpr(k, { ...c, flux: 1e-6 * F0 })
    expect(rel(tiny.D1, 2.4e-6)).toBeLessThan(1e-11)
    expect(() => P.cpr(k, { ...c, I2: 0, flux: F0 }))
      .toThrow(KernelError)
  })

  it('limits the Pearl length to thin films', () => {
    const c = { I1: 2e-6, I2: 0, delta: 0, Ib: 0, CJ: 20e-15 }
    const thin = P.cpr(k, { ...c, lambdaL: 100e-9, dFilm: 5e-9 })
    expect(rel(thin.LambdaP as number, 2 * 1e-14 / 5e-9))
      .toBeLessThan(1e-12)
    const thick = P.cpr(k, { ...c, lambdaL: 100e-9, dFilm: 50e-9 })
    expect(thick.warnings).not.toBe(thin.warnings)
  })

  const tuned = (x: number, ki = 0, psi = 0): P.Pump => ({
    ks: 1e8, ki: 1e8, kes: 1e8 - ki, kei: 1e8 - ki, DeltaS: 0,
    DeltaI: 0, gRe: x * 1e8, gIm: 0, psi
  })

  it('keeps the lossless gain identity', () => {
    for (const x of [0.01, 0.2, 0.4, 0.49]) {
      const r = P.gain(k, tuned(x), [0, 1e7, -3e7, 2e8])
      for (let i = 0; i < 4; i++) {
        const q = (j: number): number => r[8 * i + j] as number
        const one = q(0) ** 2 + q(1) ** 2 - q(2) ** 2 - q(3) ** 2
        expect(Math.abs(one - 1) / q(4)).toBeLessThan(1e-11)
        expect(rel(q(4), q(0) ** 2 + q(1) ** 2)).toBeLessThan(1e-12)
      }
    }
  })

  it('bounds phase-sensitive gain by its extrema', () => {
    const seen: number[] = []
    for (let i = 0; i < 64; i++) {
      const r = P.gain(k, tuned(0.4, 5e6, PI * i / 64), [0])
      expect(r[5]).toBeGreaterThanOrEqual((r[6] as number) - 1e-9)
      expect(r[5]).toBeLessThanOrEqual((r[7] as number) + 1e-9)
      seen.push(r[5] as number)
    }
    const r = P.gain(k, tuned(0.4, 5e6), [0])
    expect(rel(Math.max(...seen), r[7] as number))
      .toBeLessThan(1e-9)
    expect(Math.abs(Math.min(...seen) - (r[6] as number)))
      .toBeLessThan(1e-9)
  })

  it('refuses the oscillation threshold', () => {
    expect(() => P.gain(k, tuned(0.5), [0])).toThrow(KernelError)
    expect(() => P.gain(k, tuned(0.6), [0])).toThrow(KernelError)
    expect(() => P.gain(k, tuned(0.499999), [0])).not.toThrow()
  })

  it('reproduces gain, bandwidth and compression', () => {
    const { line, load } = bench()
    const D = b.DUT
    const d = P.analyze(k, { ...line, l: 4361.3e-6 }, load, 1,
      5.5e9)
    const gg = 0.4 * d.kappa
    const pump: P.Pump = { ks: d.kappa, ki: d.kappa, kes: d.ke,
      kei: d.ke, DeltaS: 0, DeltaI: 0, gRe: gg, gIm: 0, psi: 0 }
    const w = 2 * PI * d.f0
    const K = d.K as number
    const q = P.compression(k, pump, w, 0, [K, 0, 0, 0], 0)
    const dG = 10 * Math.log10(q.peakGain) - (D['gain_dB'] as
      number)
    const dP = 10 * Math.log10((q.p1 as number) / 1e-3) -
      (D['p1_proxy_dBm'] as number)
    console.log('gain error', dG, 'dB, compression error', dP, 'dB')
    expect(Math.abs(dG)).toBeLessThan(1e-6)
    expect(Math.abs(dP)).toBeLessThan(1e-4)
    expect(rel(q.bandwidth as number, D['bw_Hz'] as number))
      .toBeLessThan(1e-6)
    expect(P.compression(k, pump, w, 0, [0, 0, 0, 0], 0).p1)
      .toBeNull()
    // Weak gain has no bandwidth and no compression point.
    const weak = P.compression(k, { ...pump, gRe: 0.01 * gg }, w, 0,
      [K, 0, 0, 0], 0)
    expect(weak.bandwidth).toBeNull()
    expect(weak.p1).toBeNull()
  })

  it('solves the degenerate and two-mode compression', () => {
    const pump = tuned(0.4, 2e6)
    const w = 2 * PI * 5.5e9
    const K = -4.6e5
    const one = P.compression(k, pump, w, 0, [K, 0, 0, 0], 0)
    const same = P.compression(k, pump, w, 0, [K, K, K, K], 2)
    expect(one.p1).not.toBeNull()
    expect(same.p1).not.toBeNull()
    // The same crossing from the formulas of chapter 2.
    const at = (z: number): { N: number; G: number } => {
      const a = 0.5e8
      const g2 = 0.4e8 ** 2
      // A = a - iz and D = a + iz for equal shifts of both sides.
      const M = a * a + z * z - g2
      const re = 1 - 0.98e8 * a / M
      const im = 0.98e8 * z / M
      return { N: 0.98e8 * (a * a + z * z + g2) / (M * M),
        G: re * re + im * im }
    }
    const G1 = at(0).G * 10 ** -0.1
    let lo = 0
    let hi = -4e7
    for (let i = 0; i < 100; i++) {
      const z = (lo + hi) / 2
      if (at(z).G > G1) lo = z
      else hi = z
    }
    const p1 = HBAR * w * (lo / K) / at(lo).N
    expect(rel(one.p1 as number, p1)).toBeLessThan(1e-4)
    expect(rel(same.p1 as number, p1)).toBeLessThan(1e-3)
    const deg = P.compression(k, { ...pump, psi: 3 * PI / 4 }, w, 0,
      [K, 0, 0, 0], 1)
    expect(deg.peakGain).toBeGreaterThan(0)
  })

  it('scales three-wave and four-wave coupling', () => {
    const { line, load } = bench()
    const m = P.analyze(k, line, load, 1, 5.5e9)
    // A symmetric junction has no three-wave coefficient.
    expect(rel(m.K as number, 12 * m.g4)).toBeLessThan(1e-9)
    const j = P.cpr(k, { I1: 2e-6, I2: 0.15e-6, delta: PI / 3,
      Ib: 0, CJ: 20e-15 })
    const a = P.analyze(k, line, { ...load, LJ: j.LJ, D2: j.D2,
      D3: j.D3 }, 1, 5.5e9)
    expect(rel(a.g3, PHIB * j.D2 * a.phiZpf ** 3 / (6 * HBAR)))
      .toBeLessThan(1e-9)
    expect(rel(a.g4, PHIB * j.D3 * a.phiZpf ** 4 / (24 * HBAR)))
      .toBeLessThan(1e-9)
    const w0 = 2 * PI * a.f0
    expect(rel(a.K as number, 12 * (a.g4 - 5 * a.g3 ** 2 / w0)))
      .toBeLessThan(1e-9)
  })
})

describe('Noise and PRA', () => {
  const stages = [{ T: 50, dB: 0 }, { T: 4, dB: 20 },
    { T: 0.1, dB: 20 }, { T: 0.015, dB: 20 }]

  it('matches the occupancy vector', () => {
    const c = P.chain(k, 5.5e9, 300, 1e-3, 1, stages)
    let worst = 0
    for (const [i, s] of c.entries()) {
      worst = Math.max(worst, rel(s.n, g.chain[i + 1] as number))
    }
    console.log('occupancy, worst relative error', worst)
    expect(worst).toBeLessThan(1e-9)
    expect(rel((c[1] as P.Stage).heat, 1e-3 * 0.99))
      .toBeLessThan(1e-12)
  })

  it('reaches every simple limit', () => {
    const n = (T: number): number =>
      1 / Math.expm1(HBAR * 2 * PI * 5.5e9 / (KB * T))
    const at = (T: number, dB: number): number =>
      (P.chain(k, 5.5e9, 300, 0, 0, [{ T, dB }])[0] as P.Stage).n
    expect(rel(at(4, 0), n(300))).toBeLessThan(1e-12)
    expect(rel(at(4, 200), n(4))).toBeLessThan(1e-12)
    expect(rel(at(300, 7), n(300))).toBeLessThan(1e-12)
    expect(at(0, 200)).toBeLessThan(1e-15)
    expect(P.occupation(k, 5.5e9, 0)).toBe(0)
  })

  it('agrees with the integrated squeezing spectrum', () => {
    let worst = 0
    for (const [eta, x, R] of refs.squeezing) {
      const v = P.vacuumBudget(eta, 1 - eta, x) as P.Budget
      worst = Math.max(worst, rel(v.Rext, R))
    }
    console.log('squeezing budget, worst relative error', worst)
    expect(worst).toBeLessThan(1e-7)
  })

  it('gives 0.99 and 0.90 at one percent loss', () => {
    const v = P.vacuumBudget(0.99, 0.01, 0) as P.Budget
    expect(v.eta).toBeCloseTo(0.99, 12)
    expect(v.ratio).toBeCloseTo(0.99, 12)
    expect(v.atThreshold).toBeCloseTo(0.9, 12)
    expect((P.vacuumBudget(1, 0, 0.49) as P.Budget).ratio)
      .toBeCloseTo(1, 12)
    expect(P.vacuumBudget(0.99, 0.01, 0.5)).toBeNull()
  })
})
