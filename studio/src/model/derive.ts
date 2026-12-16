// Everything the screen shows about one revision, from one pass
// through the kernel.  Design first, then the actual state on
// that same geometry.
import {
  coupler, COUPLERS, meander, TEETH, TOOTH_MAX, TOOTH_MIN, X_END
} from '../layout/cells'
import type { Coupler } from '../layout/cells'
import { MODE_REASON } from '../kernel/abi'
import { KernelError } from '../kernel/host'
import type { Kernel } from '../kernel/host'
import * as P from '../kernel/physics'
import { DECKS } from './deck'
import type { MotherSpec, Project } from './schema'

export interface ChannelModel {
  line: P.Line
  load: P.Load
  topology: P.Topology
  mode: P.Mode | null
  reason: string
  coupler: Coupler
}

export interface PumpStudy {
  state: 'ok' | 'off' | 'threshold' | 'unavailable'
  reason: string
  // Why the single-mode picture is only a model.
  flags: string[]
  g: number
  gain_dB: number | null
  bandwidth_Hz: number | null
  gbp_Hz: number | null
  p1_W: number | null
  budget: P.Budget | null
  pump: P.Pump | null
}

export interface Study {
  revision: number
  cross: P.Cpw
  junction: P.Cpr | null
  junctionReason: string
  spec: MotherSpec
  // Requested minus realized length, then the design-state result.
  miss_nm: number
  design: ChannelModel
  device: ChannelModel
  witness: ChannelModel
  lead_H: number
  leadSource: 'trial' | 'routed'
  pump: PumpStudy
  stages: P.Stage[]
  n_device: number
  Bpar_T: number
  Bperp_T: number
  // Flux quantum times the hole density.
  Bmatch_T: number | null
}

const NONE: P.Load = P.NO_LOAD

function reasonOf(e: unknown): string {
  if (e instanceof KernelError) {
    if (e.status === 8) {
      return MODE_REASON[e.detail] ?? 'No isolated mode'
    }
    return 'The model rejects this value (' + e.message + ')'
  }
  throw e
}

// Flux quantum over 2 pi, read back from a unit junction.
export function reducedFlux(k: P.CprInput | null, kernel: Kernel):
  number {
  return P.cpr(kernel, k ?? {
    I1: 1, I2: 0, delta: 0, Ib: 0, CJ: 0
  }).LJ
}

export function lossNpPerM(
  f: number, v: number, Q: number
): number {
  return Math.PI * f / (v * Q)
}

// Design-state loss floor.  The comparison keeps its length.
const REF_Q = 1e5
const REF_RC = 2e-4

export interface Terminal {
  load: P.Load
  topology: P.Topology
  junction: P.Cpr | null
  // Empty when the device has enough data for a model.
  reason: string
}

// Critical current at the present gate voltage.
export function gatedCurrent(p: Project): {
  I: number | null; reason: string
} {
  if (p.device.I1_A !== null && !p.gate.enabled) {
    return { I: p.device.I1_A, reason: '' }
  }
  const t = [...p.gate.table].sort((a, b) => a.V - b.V)
  if (p.gate.enabled && t.length >= 2) {
    const V = p.gate.voltage_V
    for (let i = 0; i + 1 < t.length; i++) {
      const a = t[i] as { V: number; Ic_A: number }
      const b = t[i + 1] as { V: number; Ic_A: number }
      if (V >= a.V && V <= b.V && b.V > a.V) {
        const x = (V - a.V) / (b.V - a.V)
        return { I: a.Ic_A + x * (b.Ic_A - a.Ic_A), reason: '' }
      }
    }
    return { I: null, reason: 'This gate voltage is not measured' }
  }
  if (p.device.I1_A !== null) {
    return { I: p.device.I1_A, reason: '' }
  }
  return { I: null, reason: 'The critical current is not measured' }
}

export function terminal(
  p: Project, k: Kernel, lead: number
): Terminal {
  const d = p.device
  const g = p.gate
  const wired = g.enabled && p.probes.gate
  const base: P.Load = {
    ...NONE, Rc: d.Rc_ohm, Llead: lead, CJ: d.CJ_F,
    Gp: 1 / d.Rp_ohm, Cgt: wired ? g.Cgt_F : 0,
    Cgb: wired ? g.Cgb_F : 0, Cg0: wired ? g.Cg0_F : 0,
    Ggate: wired ? g.Ggate_S : 0
  }
  if (d.kind === 'short') {
    return {
      load: NONE, topology: 0, junction: null, reason: ''
    }
  }
  if (d.kind === 'strip') {
    return {
      load: { ...base, Lstrip: d.strip_H, Gp: 0, CJ: 0 },
      topology: 2, junction: null, reason: ''
    }
  }
  const I = gatedCurrent(p)
  if (I.I === null) {
    return { load: base, topology: 1, junction: null,
      reason: I.reason }
  }
  const B = p.intent.field_T * Math.cos(p.intent.tilt_rad)
  const flux = d.fieldModel === 'uniform' && d.dFlux_m !== null
    ? B * d.side_m * d.dFlux_m : undefined
  try {
    const j = P.cpr(k, {
      I1: I.I, I2: d.I2_A, delta: d.delta_rad, Ib: d.Ib_A,
      CJ: d.CJ_F, ...(flux === undefined ? {} : { flux }),
      ...(d.dSelf_m === null ? {} :
        { area: d.area_m2, dSelf: d.dSelf_m }),
      ...(d.lambdaL_m === null || d.flake_m === null ? {} :
        { lambdaL: d.lambdaL_m, dFilm: d.flake_m })
    })
    return {
      load: { ...base, LJ: j.LJ, D2: j.D2, D3: j.D3 },
      topology: 1, junction: j, reason: ''
    }
  } catch (e) {
    const why = e instanceof KernelError && e.status === 4
      ? 'The bias exceeds the critical current' : reasonOf(e)
    return { load: base, topology: 1, junction: null, reason: why }
  }
}

function solve(
  k: Kernel, line: P.Line, t: Terminal, f: number, c: Coupler
): ChannelModel {
  const out: ChannelModel = {
    line, load: t.load, topology: t.topology, mode: null,
    reason: t.reason, coupler: c
  }
  if (t.reason) return out
  try {
    out.mode = P.analyze(k, line, t.load, t.topology, f)
  } catch (e) {
    out.reason = reasonOf(e)
  }
  return out
}

export interface Design {
  spec: MotherSpec
  miss_nm: number
  model: ChannelModel
}

export function lengthRange(c: Coupler): [number, number] {
  const base = X_END - c.x0_nm
  return [base + 2 * TOOTH_MIN, base + 2 * TEETH * TOOTH_MAX]
}

// Coupler and length for the target, from the low-loss state.
export function design(
  p: Project, k: Kernel, cross: P.Cpw
): Design {
  const deck = DECKS[p.stack.deckId]
  const f = p.intent.target_Hz
  const want = 2 * Math.PI * p.intent.externalBW_Hz
  const t0 = terminal(p, k, p.device.trialLead_H)
  const control = p.intent.tuneTo === 'control' || t0.reason !== ''
  const t: Terminal = control
    ? { load: NONE, topology: 0, junction: null, reason: '' }
    : {
      ...t0,
      load: { ...t0.load, Rc: Math.min(t0.load.Rc, REF_RC) }
    }
  const line = (c: Coupler, l: number): P.Line => ({
    Z: cross.Z, v: cross.v,
    alpha: lossNpPerM(f, cross.v, Math.max(REF_Q, p.line.Qline)),
    l: l * 1e-9, R0: p.line.R0_ohm, Lbond: p.line.Lbond_H,
    Cc: c.Cc_F
  })
  let best: {
    c: Coupler; l: number; miss: number; m: P.Mode | null
    cost: number
  } | null = null
  const pick = p.line.couplerId === null ? COUPLERS
    : [coupler(p.line.couplerId)]
  let last = ''
  let fixed = p.line.l_nm
  if (control && fixed === null) {
    // The spectator itself sits on the target.  The device then
    // shares that length.
    const c = coupler('F1')
    const [lo, hi] = lengthRange(c)
    try {
      fixed = Math.round(P.synthesize(k, line(c, 0), t.load,
        t.topology, f, lo * 1e-9, hi * 1e-9,
        2 * deck.grid_nm * 1e-9).l * 1e9)
    } catch (e) {
      last = reasonOf(e)
    }
  }
  for (const c of pick) {
    const [lo, hi] = lengthRange(c)
    const step = 2 * deck.grid_nm
    try {
      let l = fixed ?? 0
      let miss = 0
      let m: P.Mode | null
      if (l === 0) {
        m = P.synthesize(k, line(c, 0), t.load, t.topology, f,
          lo * 1e-9, hi * 1e-9, step * 1e-9)
        l = meander(Math.round(m.l * 1e9), c.x0_nm,
          deck.grid_nm).l_nm
      } else {
        const q = meander(l, c.x0_nm, deck.grid_nm)
        l = q.l_nm
        miss = q.miss_nm
      }
      m = P.analyze(k, line(c, l), t.load, t.topology, f)
      const cost = Math.abs(Math.log(m.ke / want))
      if (!best || cost < best.cost) best = { c, l, miss, m, cost }
    } catch (e) {
      last = reasonOf(e)
    }
  }
  if (!best) {
    // Keep a drawable chip and say why it misses the target.
    const c = coupler(p.line.couplerId ?? 'F4')
    const near = cross.v / (4 * f) * 1e9
    const q = meander(Math.round(near), c.x0_nm, deck.grid_nm)
    best = { c, l: q.l_nm, miss: q.miss_nm, m: null, cost: 0 }
  }
  const wc = coupler('F1')
  const spec: MotherSpec = {
    W_nm: p.line.W_nm, S_nm: p.line.S_nm, l_nm: best.l,
    couplerId: best.c.id,
    witness_l_nm: meander(best.l, wc.x0_nm, deck.grid_nm).l_nm,
    witnessCouplerId: wc.id, deckId: p.stack.deckId,
    pins: p.line.pins, pinShape: p.line.pinShape,
    pinStrip: p.line.pinStrip, kelvin: p.probes.kelvin,
    gate: p.probes.gate, placement: p.placement
  }
  return {
    spec, miss_nm: best.miss,
    model: {
      line: line(best.c, best.l), load: t.load,
      topology: t.topology, mode: best.m, reason: last,
      coupler: best.c
    }
  }
}

function pumpStudy(p: Project, k: Kernel, d: ChannelModel):
  PumpStudy {
  const none = (
    state: PumpStudy['state'], reason: string
  ): PumpStudy => ({
    state, reason, flags: [], g: 0, gain_dB: null,
    bandwidth_Hz: null, gbp_Hz: null, p1_W: null, budget: null,
    pump: null
  })
  const m = d.mode
  if (p.pump.kind === 'off') return none('off', 'The pump is off')
  if (!m) return none('unavailable', d.reason)
  if (p.device.kind !== 'jj') {
    return none('unavailable', 'A linear strip cannot amplify')
  }
  if (p.pump.kind === '3wm' && m.g3 === 0) {
    return none('unavailable',
      'Three-wave mixing needs a nonzero cubic term')
  }
  const g = p.pump.gOverKappa * m.kappa
  if (p.pump.gOverKappa >= 0.5 * (1 - 1e-8)) {
    return {
      ...none('threshold', 'The pump is at or above oscillation'), g
    }
  }
  const w0 = 2 * Math.PI * m.f0
  const flags: string[] = []
  if (m.Ql < 20) flags.push('Loaded Q is below 20')
  if (m.phiZpf > 0.2) flags.push('Phase fluctuations are large')
  if (Math.abs(m.g3) / w0 > 0.01) flags.push('g3 is not small')
  if (m.K !== null && Math.abs(m.K) / w0 > 0.01) {
    flags.push('Kerr is not small')
  }
  const pump: P.Pump = {
    ks: m.kappa, ki: m.kappa, kes: m.ke, kei: m.ke, DeltaS: 0,
    DeltaI: 0, gRe: g, gIm: 0, psi: 0
  }
  try {
    const c = P.compression(k, pump, w0, 0,
      [m.K ?? 0, 0, 0, 0], 0)
    return {
      state: 'ok', reason: '', flags, g,
      gain_dB: 10 * Math.log10(c.peakGain),
      bandwidth_Hz: c.bandwidth, gbp_Hz: c.gbp, p1_W: c.p1,
      budget: P.vacuumBudget(m.ke, m.ki, g), pump
    }
  } catch (e) {
    return { ...none('unavailable', reasonOf(e)), flags, g }
  }
}

// routed is the lead inductance of an accepted, current patch.
export function study(
  p: Project, k: Kernel, routed: number | null = null
): Study {
  const s = p.stack
  const cross = P.cpw(k, {
    W: p.line.W_nm * 1e-9, S: p.line.S_nm * 1e-9,
    Hs: s.wafer.thickness_m, t: s.film.thickness_m, er: s.wafer.er,
    Lc: s.film.sheet_H, Lg: s.film.sheet_H,
    ...(p.line.eeOverride === null ? {} : { ee: p.line.eeOverride })
  })
  const frozen = p.mother.status === 'frozen' ? p.mother.spec : null
  let design0: Design
  if (frozen) {
    // Never synthesize on a frozen mask.
    const d = design({
      ...p, line: {
        ...p.line, l_nm: frozen.l_nm, couplerId: frozen.couplerId
      }
    }, k, cross)
    design0 = { ...d, spec: frozen, miss_nm: 0 }
  } else design0 = design(p, k, cross)
  const { spec } = design0
  const f = p.intent.target_Hz
  const mk = (c: Coupler, l: number): P.Line => ({
    Z: cross.Z, v: cross.v,
    alpha: lossNpPerM(f, cross.v, p.line.Qline), l: l * 1e-9,
    R0: p.line.R0_ohm, Lbond: p.line.Lbond_H, Cc: c.Cc_F
  })
  const lead = routed ?? p.device.trialLead_H
  const term = terminal(p, k, lead)
  const cd = coupler(spec.couplerId)
  const cw = coupler(spec.witnessCouplerId)
  const device = solve(k, mk(cd, spec.l_nm), term, f, cd)
  const witness = solve(k, mk(cw, spec.witness_l_nm),
    { load: NONE, topology: 0, junction: null, reason: '' }, f, cw)
  const fChain = device.mode?.f0 ?? f
  const stages = P.chain(k, fChain, 300, p.fridge.probe_W,
    p.fridge.duty,
    p.fridge.nodes.map(n => ({ T: n.T_K, dB: n.dB })))
  const B = p.intent.field_T
  const rho = p.line.pins === 'fine' ? 1.2e12
    : p.line.pins === 'optical' ? 1 / 144e-12 : null
  return {
    revision: p.revision, cross, junction: term.junction,
    junctionReason: term.reason, spec, miss_nm: design0.miss_nm,
    design: design0.model, device, witness, lead_H: lead,
    leadSource: routed === null ? 'trial' : 'routed',
    pump: pumpStudy(p, k, device), stages,
    n_device: stages[stages.length - 1]?.n ?? NaN,
    Bpar_T: B * Math.cos(p.intent.tilt_rad),
    Bperp_T: B * Math.sin(p.intent.tilt_rad),
    Bmatch_T: rho === null ? null
      : reducedFlux(null, k) * 2 * Math.PI * rho
  }
}
