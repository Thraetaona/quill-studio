// From two fitted sweeps back to one device, and what stays open.
import { beforeAll, describe, expect, it } from 'vitest'
import { invert, InverseError, sheetFrom } from
  '../src/data/inverse'
import type { InverseInput, Observed } from '../src/data/inverse'
import { Xorshift } from '../src/data/simulate'
import { cholesky, learn } from '../src/data/uncertainty'
import { canonical } from '../src/io/digest'
import type { Kernel } from '../src/kernel/host'
import { Executor } from '../src/kernel/executor'
import * as P from '../src/kernel/physics'
import * as C from '../src/model/commands'
import { gatedCurrent, study } from '../src/model/derive'
import { preset } from '../src/model/presets'
import { parseProject } from '../src/model/schema'
import type { Project, Run } from '../src/model/schema'
import { cardChanges, compare, cooldown, createCard, lastFit,
  lastRun, learnedNow, pairKey, pairProblems, setCondition,
  startNext } from '../src/ui/measure'
import { Store } from '../src/ui/store'
import { openKernel, rel } from './load'

const PI = Math.PI
let k: Kernel
beforeAll(async () => { k = await openKernel() })

const COV: Observed['cov'] = [1e2, 0, 0, 1e-16]

// Exact observations of a chip with hidden line and end values.
interface Hidden {
  v: number; alpha: number; R: number; LJ: number; CJ: number
  lead: number; Gp: number
}
function chip(h: Partial<Hidden> = {}): {
  input: InverseInput; truth: Hidden
} {
  const s = study(preset('chip1', 'x'), k)
  const d = s.device
  const t: Hidden = {
    v: s.cross.v * 0.97, alpha: d.line.alpha * 1.3, R: 0.004,
    LJ: d.load.LJ * 1.08, CJ: d.load.CJ, lead: d.load.Llead,
    Gp: d.load.Gp, ...h
  }
  const Cp = 1 / (s.witness.line.Z * s.witness.line.v)
  const line = (l: P.Line): P.Line =>
    ({ ...l, v: t.v, alpha: t.alpha, Z: 1 / (Cp * t.v) })
  const load: P.Load = { ...d.load, LJ: t.LJ, CJ: t.CJ,
    Llead: t.lead, Rc: t.R, Gp: t.Gp }
  const see = (m: P.Mode): Observed => ({
    f0: m.f0, loss: m.ki / (2 * PI * m.f0), cov: COV,
    Qex: 2 * PI * m.f0 / m.ke
  })
  return {
    truth: t, input: {
      witness: see(P.analyze(k, line(s.witness.line), load, 0,
        5.5e9)),
      device: see(P.analyze(k, line(d.line), load, 1, 5.4e9)),
      lineW: s.witness.line, lineD: d.line,
      load: { ...d.load, CJ: t.CJ, Gp: t.Gp, Rc: 0 },
      fixed: 'C', sinusoidal: true,
      Ib: 0, junction: true, lossPower: 0
    }
  }
}

describe('Calibration', () => {
  it('recovers the hidden line, junction and loss', () => {
    const { input, truth } = chip()
    const r = invert(k, input)
    const e = [rel(r.v, truth.v), rel(r.alpha, truth.alpha),
      rel(r.LJ as number, truth.LJ), rel(r.R, truth.R)]
    console.log('inverse, relative errors', e)
    expect(Math.max(...e.slice(0, 3))).toBeLessThan(1e-6)
    // The aggregate resistance also holds the junction shunt and
    // sees no capacitance, so it is exact only without both.
    expect(e[3]).toBeLessThan(1e-3)
    const plain = chip({ CJ: 0, Gp: 0 })
    expect(rel(invert(k, plain.input).R, plain.truth.R))
      .toBeLessThan(1e-7)
    const phiB = 6.62607015e-34 / (4 * PI * 1.602176634e-19)
    expect(rel(r.Ic as number, phiB / truth.LJ)).toBeLessThan(1e-6)
    expect(r.bound).toBe(false)
    // The whole end looks like one slightly larger inductor.
    expect(r.Lterm).toBeGreaterThan(truth.LJ + truth.lead)
    expect(r.Lterm).toBeLessThan(1.1 * (truth.LJ + truth.lead))
  })

  it('agrees with the ideal tangent formula', () => {
    // Lossless pair with no port, Z p. 28 Eq. (12).
    const line: P.Line = { Z: 50, v: 1.2e8, alpha: 1e-4, l: 5e-3,
      R0: 50, Lbond: 0, Cc: 1e-17 }
    const L = 0.2e-9
    const w = P.analyze(k, line, P.NO_LOAD, 0, 6e9)
    const d = P.analyze(k, line, { ...P.NO_LOAD, Lstrip: L }, 2,
      5.6e9)
    const see = (m: P.Mode): Observed => ({ f0: m.f0,
      loss: m.ki / (2 * PI * m.f0), cov: COV, Qex: null })
    const r = invert(k, { witness: see(w), device: see(d),
      lineW: { ...line, v: 1.1e8 }, lineD: { ...line, v: 1.1e8 },
      load: P.NO_LOAD, fixed: 'Z', sinusoidal: false, Ib: 0,
      junction: false, lossPower: 0 })
    const x = PI * d.f0 / (2 * w.f0)
    const ideal = 50 * Math.cos(x) / Math.sin(x) / (2 * PI * d.f0)
    expect(rel(r.Lterm, L)).toBeLessThan(1e-6)
    expect(rel(ideal, L)).toBeLessThan(1e-3)
    expect(r.LJ).toBeNull()
    expect(r.Ic).toBeNull()
  })

  it('shows that CJ and the lead trade against LJ', () => {
    // Different junctions with one and the same pair of dips.
    const { input } = chip()
    const base = invert(k, input)
    const other = [0.5, 1.5].flatMap(a => [0.8, 1.2].map(b =>
      invert(k, { ...input, load: { ...input.load,
        CJ: input.load.CJ * a, Llead: input.load.Llead * b } })))
    const LJ = other.map(r => r.LJ as number)
    for (const r of other) {
      expect(rel(r.Lterm, base.Lterm)).toBeLessThan(1e-9)
    }
    expect(Math.max(...LJ) / Math.min(...LJ)).toBeGreaterThan(1.2)
    const s = learn(k, { inverse: input, draws: 64, seed: 3,
      CJrange: 0.2, leadRange: 0.2 })
    const [lo, hi] = s.LJsystematic as [number, number]
    console.log('LJ from', lo * 1e12, 'to', hi * 1e12, 'pH')
    expect(hi - lo).toBeGreaterThan(
      4 * ((s.LJ?.hi ?? 0) - (s.LJ?.lo ?? 0)))
    expect(lo).toBeLessThan(base.LJ as number)
    expect(hi).toBeGreaterThan(base.LJ as number)
  })

  it('gives no critical current for an unknown relation', () => {
    const { input } = chip()
    const r = invert(k, { ...input, sinusoidal: false })
    expect(r.LJ).not.toBeNull()
    expect(r.Ic).toBeNull()
    // A known bias adds in quadrature.
    const b = invert(k, { ...input, Ib: 1e-6 })
    expect(rel(b.Ic as number, Math.hypot(1e-6,
      invert(k, input).Ic as number))).toBeLessThan(1e-12)
  })

  it('reports a bound instead of a negative resistance', () => {
    const { input } = chip({ R: 0 })
    const low: InverseInput = { ...input, device: {
      ...input.device, loss: input.device.loss * 0.97,
      cov: [1e2, 0, 0, (input.device.loss * 0.03) ** 2] } }
    const r = invert(k, low)
    expect(r.R).toBe(0)
    expect(r.bound).toBe(true)
    expect(r.rUpper).toBeGreaterThan(0)
    expect(r.LJ).toBeGreaterThan(0)
    expect(() => invert(k, { ...input, device: { ...input.device,
      f0: input.witness.f0 * 1.05 } })).toThrow(InverseError)
    expect(() => invert(k, { ...input, witness: { ...input.witness,
      loss: 0 } })).toThrow(InverseError)
  })

  it('carries the covariance of both fits', () => {
    const a = [4, 2, 0.6, 2, 5, 1.5, 0.6, 1.5, 3]
    const l = cholesky(a, 3)
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let s = 0
        for (let n = 0; n < 3; n++) {
          s += (l[3 * i + n] as number) * (l[3 * j + n] as number)
        }
        expect(s).toBeCloseTo(a[3 * i + j] as number, 12)
      }
    }
    expect(() => cholesky([1, 2, 2, 1], 2)).toThrow(/not positive/)
    const { input } = chip()
    const f = input.device.f0
    const sd = 3e4
    const wide = { ...input, device: { ...input.device,
      cov: [sd * sd, 0, 0, 1e-20] as Observed['cov'] } }
    const r = learn(k, { inverse: wide, draws: 400, seed: 9,
      CJrange: 0.2, leadRange: 0.2 })
    // A central difference through the exact inverse.
    const at = (d: number): number => invert(k, { ...wide,
      device: { ...wide.device, f0: f + d } }).Lterm
    const want = Math.abs(at(sd) - at(-sd)) / 2 * 2 * 1.96
    const got = r.Lterm.hi - r.Lterm.lo
    console.log('95 percent width', got, 'linear', want)
    expect(rel(got, want)).toBeLessThan(0.15)
    expect(r.invalid).toBe(0)
    // The same seed repeats and another one differs.
    const again = (seed: number): string => JSON.stringify(learn(k,
      { inverse: wide, draws: 32, seed, CJrange: 0.2,
        leadRange: 0.2 }))
    expect(again(9)).toBe(again(9))
    expect(again(9)).not.toBe(again(10))
  })

  it('blocks a coupling that contradicts its model', () => {
    const { input } = chip()
    const off = { ...input, device: { ...input.device,
      Qex: (input.device.Qex as number) * 1.3 } }
    const r = learn(k, { inverse: off, draws: 16, seed: 1,
      CJrange: 0.2, leadRange: 0.2 })
    expect(r.ok).toBe(false)
    expect(r.reasons.join()).toMatch(/Device coupling/)
  })

  it('never reads a gate map outside its range', () => {
    const p = preset('grenoble', 'x')
    const with_ = (V: number, table: { V: number; Ic_A: number }[]):
      ReturnType<typeof gatedCurrent> => gatedCurrent({ ...p,
      gate: { ...p.gate, voltage_V: V, table } } as Project)
    const up = [{ V: 0, Ic_A: 1e-7 }, { V: 10, Ic_A: 3e-7 },
      { V: 20, Ic_A: 1e-6 }]
    const down = [...up].reverse()
    for (const t of [up, down]) {
      expect(with_(5, t).I).toBeCloseTo(2e-7, 15)
      expect(with_(20, t).I).toBe(1e-6)
      expect(with_(20.01, t).I).toBeNull()
      expect(with_(-0.01, t).I).toBeNull()
    }
    expect(with_(0, up.slice(0, 1)).I).toBeNull()
    expect(with_(5, []).reason).toMatch(/not measured/)
  })

  it('turns one wave speed back into film inductance', () => {
    const q = { W: 12e-6, S: 6e-6, Hs: 500e-6, t: 200e-9, er: 11.7 }
    const c = P.cpw(k, { ...q, Lc: 0.2e-12, Lg: 0.2e-12 })
    const d = P.cpw(k, { ...q, Lc: 0.31e-12, Lg: 0.31e-12 })
    expect(rel(sheetFrom(c, d.v) as number, 0.31e-12))
      .toBeLessThan(1e-9)
    expect(sheetFrom(c, 3e8)).toBeNull()
  })
})

// ----- the whole loop through the store, as the buttons run it -----

async function open(): Promise<Store> {
  const x = await Executor.open(false)
  return new Store(x, { id: 'test', digest: 'test' })
}

describe('Calibration', () => {
  it('runs cooldown, compare, card and Chip #2', async () => {
    const s = await open()
    const start = s.now()
    await cooldown(s)
    expect(s.ui.error).toBe('')
    const p = s.history.project
    for (const c of ['witness', 'device'] as const) {
      const r = lastRun(p, c) as Run
      const f = lastFit(p, c)
      expect(r.origin).toBe('synthetic')
      expect(f?.good, f?.gates.join()).toBe(true)
      expect(f?.synthetic).toBe(true)
      expect(f?.runHash).toBe(r.hash)
      const m = start.s[c].mode as P.Mode
      expect(rel(f?.f0 ?? 0, m.f0)).toBeLessThan(1e-6)
      expect(rel(f?.Ql ?? 0, m.Ql)).toBeLessThan(0.01)
    }
    expect(pairProblems(p)).toEqual([])
    await compare(s)
    expect(s.learnError).toBe('')
    const l = s.now()
    const v = learnedNow(s, l)
    expect(v?.ok, v?.reasons.join()).toBe(true)
    const LJ = start.s.junction?.LJ as number
    console.log('loop, LJ error', rel(v?.best.LJ ?? 0, LJ),
      'Rc', v?.best.R, 'bound', v?.best.bound)
    expect(rel(v?.best.LJ ?? 0, LJ)).toBeLessThan(0.01)
    expect(rel(v?.best.v ?? 0, start.s.cross.v)).toBeLessThan(1e-4)

    const before = canonical(s.history.project)
    createCard(s)
    const q = s.history.project
    const card = q.cards[0]
    expect(q.cards.length).toBe(1)
    expect(card?.synthetic).toBe(true)
    expect(card?.parentId).toBeNull()
    expect(card?.traceHashes).toEqual(
      [lastRun(q, 'witness')?.hash, lastRun(q, 'device')?.hash])
    expect(card?.fitIds).toEqual(
      [lastFit(q, 'witness')?.id, lastFit(q, 'device')?.id])
    expect(card && cardChanges(q, l.s, card).length).toBe(5)
    // Only the card changed.  The chip and its sweeps did not.
    expect(canonical({ ...q, cards: [], revision: 0 }))
      .toBe(canonical({ ...JSON.parse(before) as Project,
        revision: 0 }))
    parseProject(JSON.parse(JSON.stringify(q)))

    startNext(s, card as NonNullable<typeof card>)
    const n = s.history.project
    expect(n.id).not.toBe(q.id)
    expect(n.parent).toMatchObject({ id: q.id })
    expect(n.mother.status).toBe('draft')
    expect(n.name).toBe('QuILL Chip #2')
    expect(n.runs).toEqual(q.runs)
    expect(lastRun(n, 'device')).toBeNull()
    s.undo()
    expect(s.history.project.id).toBe(q.id)
    s.undo()
    expect(s.history.project.cards).toEqual([])
  })

  it('drops a comparison when the model moves', async () => {
    const s = await open()
    await cooldown(s)
    await compare(s)
    expect(learnedNow(s, s.now())).not.toBeNull()
    const p = s.history.project
    const a = pairKey(p, s.now().s)
    s.commit('x', 'x', C.setDevice(p, { CJ_F: 25e-15 }))
    expect(pairKey(s.history.project, s.now().s)).not.toBe(a)
    expect(learnedNow(s, s.now())).toBeNull()
    s.undo()
    expect(learnedNow(s, s.now())).not.toBeNull()
  })

  it('refuses a pair from different conditions', async () => {
    const s = await open()
    await cooldown(s)
    const p = s.history.project
    const w = lastRun(p, 'witness') as Run
    const list = (x: Parameters<typeof setCondition>[2]): string =>
      pairProblems(setCondition(p, w.id, x)).join()
    expect(list({ T_K: 0.2 })).toMatch(/different temperatures/)
    expect(list({ T_K: 0 })).toMatch(/Enter the temperature/)
    expect(list({ field_T: 1 })).toMatch(/different fields/)
    const mixed = { ...p, runs: p.runs.map(r => r.id === w.id
      ? { ...r, origin: 'imported' as const } : r) }
    expect(pairProblems(mixed).join()).toMatch(/practice data/)
    const moved = { ...p, runs: p.runs.map(r => r.id === w.id
      ? { ...r, motherHash: 'f'.repeat(64) } : r) }
    expect(pairProblems(moved).join()).toMatch(/different chips/)
  })

  it('keeps a practice label through the file format', async () => {
    const s = await open()
    await cooldown(s)
    const p = s.history.project
    const r = lastRun(p, 'device') as Run
    // A forged fit that hides its synthetic origin is refused.
    const lie = { ...p, fits: p.fits.map(f => f.runId === r.id
      ? { ...f, synthetic: false } : f) }
    expect(() => parseProject(JSON.parse(JSON.stringify(lie))))
      .toThrow(/synthetic origin/)
  })

  it('labels stress runs and fails their fits', async () => {
    for (const [stress, why] of [
      ['second-pole', /resonance|residual|circle/i],
      ['spike', /spike/i], ['ripple', /residual/i]
    ] as const) {
      const s = await open()
      s.set({ stress: [stress] })
      await cooldown(s)
      const f = lastFit(s.history.project, 'device')
      expect(f?.good, stress).toBe(false)
      expect(f?.gates.join(), stress).toMatch(why)
      await compare(s)
      expect(s.learnError, stress).toMatch(/fit failed/)
      createCard(s)
      expect(s.history.project.cards).toEqual([])
    }
  })

  it('has no resonance to fit in the diode story', async () => {
    const s = await open()
    s.commit('open', 'open', { ...preset('diode', 'z'), revision:
      s.history.project.revision })
    await cooldown(s)
    const p = s.history.project
    expect(lastRun(p, 'device')?.note).toMatch(/No usable/)
    expect(lastFit(p, 'device')).toBeNull()
    await compare(s)
    expect(s.learnError).toMatch(/fit failed|has no fit/)
    expect(pairProblems(p)).toContain('The device has no fit')
  })

  it('draws the same noise for the same seed', () => {
    const a = new Xorshift(0x13579bdf)
    const b = new Xorshift(0x13579bdf)
    expect([a.pair(), a.pair()]).toEqual([b.pair(), b.pair()])
  })
})
