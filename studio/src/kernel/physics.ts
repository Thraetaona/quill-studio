// Named views of the numeric jobs.  Units are SI throughout.
// No formula lives here, only field order.
import { Kernel, KernelError } from './host'
import type { Numbers, Reply } from './pack'

function at(a: ArrayLike<number> | null | undefined, i: number):
  number {
  const x = a?.[i]
  if (x === undefined) throw Error('Missing kernel output')
  return x
}

export interface Cpw {
  ee: number; C: number; Lm: number; gc: number; gg: number
  Lk: number; Z: number; v: number; alphaK: number
  warnings: number
}

export interface CpwInput {
  W: number; S: number; Hs: number; t: number; er: number
  Lc: number; Lg: number; ee?: number
}

export function cpw(k: Kernel, i: CpwInput): Cpw {
  const r = k.ok(1, [[
    i.W, i.S, i.Hs, i.t, i.er, i.Lc, i.Lg, i.ee ?? 0
  ]], [1])
  const o = r.out[0]
  return {
    ee: at(o, 0), C: at(o, 1), Lm: at(o, 2), gc: at(o, 3),
    gg: at(o, 4), Lk: at(o, 5), Z: at(o, 6), v: at(o, 7),
    alphaK: at(o, 8), warnings: r.warnings
  }
}

export interface CprInput {
  I1: number; I2: number; delta: number; Ib: number; CJ: number
  phiPrev?: number; flux?: number; area?: number; dSelf?: number
  lambdaL?: number; dFilm?: number
}

export interface Cpr {
  phi0: number; D1: number; D2: number; D3: number; LJ: number
  IcPlus: number; IcMinus: number; wp: number | null
  LambdaP: number | null; lambdaJ: number | null
  warnings: number
}

export function cpr(k: Kernel, i: CprInput): Cpr {
  const self = i.area !== undefined && i.dSelf !== undefined
  const film = i.lambdaL !== undefined && i.dFilm !== undefined
  const r = k.ok(2, [[
    i.I1, i.I2, i.delta, i.Ib, i.CJ, i.phiPrev ?? 0, i.flux ?? 0,
    self ? i.area as number : 0, self ? i.dSelf as number : 0,
    film ? i.lambdaL as number : 0, film ? i.dFilm as number : 0
  ], [
    i.flux === undefined ? 0 : 1, i.phiPrev === undefined ? 0 : 1,
    self ? 1 : 0, film ? 1 : 0
  ]], [1, 1])
  const o = r.out[0]
  const u = r.out[1]
  return {
    phi0: at(o, 0), D1: at(o, 1), D2: at(o, 2), D3: at(o, 3),
    LJ: at(o, 4), IcPlus: at(o, 5), IcMinus: at(o, 6),
    wp: at(u, 0) ? at(o, 7) : null,
    LambdaP: at(u, 1) ? at(o, 8) : null,
    lambdaJ: at(u, 2) ? at(o, 9) : null,
    warnings: r.warnings
  }
}

export interface Lead {
  length: number; width: number; thickness: number; sheet: number
}

export interface Leads {
  Lgeom: number; Lkin: number; Llead: number; warnings: number
}

export function leads(
  k: Kernel, rows: readonly Lead[], pads = 0, mutual = 0
): Leads {
  const flat = rows.flatMap(r =>
    [r.length, r.width, r.thickness, r.sheet])
  const r = k.ok(3, [flat, [pads, mutual]], [1])
  const o = r.out[0]
  return {
    Lgeom: at(o, 0), Lkin: at(o, 1), Llead: at(o, 2),
    warnings: r.warnings
  }
}

export interface Line {
  Z: number; v: number; alpha: number; l: number; R0: number
  Lbond: number; Cc: number
}

export interface Load {
  Rc: number; Llead: number; LJ: number; CJ: number; Gp: number
  D2: number; D3: number; Lstrip: number; Cgt: number
  Cgb: number; Cg0: number; Ggate: number
}

export const NO_LOAD: Load = {
  Rc: 0, Llead: 0, LJ: 0, CJ: 0, Gp: 0, D2: 0, D3: 0, Lstrip: 0,
  Cgt: 0, Cgb: 0, Cg0: 0, Ggate: 0
}

export type Topology = 0 | 1 | 2 | 3
export const TOPOLOGY = { short: 0, jj: 1, strip: 2, open: 3 } as
  const

function lineRow(l: Line): number[] {
  return [l.Z, l.v, l.alpha, l.l, l.R0, l.Lbond, l.Cc]
}

function loadRow(l: Load): number[] {
  return [
    l.Rc, l.Llead, l.LJ, l.CJ, l.Gp, l.D2, l.D3, l.Lstrip, l.Cgt,
    l.Cgb, l.Cg0, l.Ggate
  ]
}

export interface Mode {
  l: number; f0: number; kappa: number; ke: number; ki: number
  kc: number; Ql: number; Qex: number | null; Qi: number | null
  Ltot: number | null; p: number; phiZpf: number; g3: number
  g4: number; K: number | null; warnings: number
}

function mode(r: Reply): Mode {
  const o = r.out[0]
  const u = r.out[1]
  return {
    l: at(o, 0), f0: at(o, 1), kappa: at(o, 2), ke: at(o, 3),
    ki: at(o, 4), kc: at(o, 5), Ql: at(o, 6),
    Qex: at(u, 0) ? at(o, 7) : null,
    Qi: at(u, 1) ? at(o, 8) : null,
    Ltot: at(u, 2) ? at(o, 9) : null,
    p: at(o, 10), phiZpf: at(o, 11), g3: at(o, 12), g4: at(o, 13),
    K: at(u, 3) ? at(o, 14) : null, warnings: r.warnings
  }
}

export function analyze(
  k: Kernel, line: Line, load: Load, topo: Topology, fRef: number
): Mode {
  return mode(k.ok(4, [
    lineRow(line), loadRow(load), [topo, 0], [fRef, 0, 0, 0]
  ], [1, 1]))
}

export function synthesize(
  k: Kernel, line: Line, load: Load, topo: Topology,
  fTarget: number, minL: number, maxL: number, stepL: number
): Mode {
  return mode(k.ok(4, [
    lineRow({ ...line, l: 0 }), loadRow(load), [topo, 1],
    [fTarget, minL, maxL, stepL]
  ], [1, 1]))
}

// Interleaved real and imaginary parts.
export function reflection(
  k: Kernel, line: Line, load: Load, topo: Topology, f: Numbers
): Float64Array {
  const r = k.ok(5, [lineRow(line), loadRow(load), [topo], f],
    [f.length])
  return r.out[0] as Float64Array
}

export interface Pump {
  ks: number; ki: number; kes: number; kei: number
  DeltaS: number; DeltaI: number; gRe: number; gIm: number
  psi: number
}

function pumpRow(p: Pump): number[] {
  return [
    p.ks, p.ki, p.kes, p.kei, p.DeltaS, p.DeltaI, p.gRe, p.gIm,
    p.psi
  ]
}

// Rows of rRe, rIm, tRe, tIm, Gsignal, Gpsi, Gmin, Gmax.
export function gain(k: Kernel, p: Pump, w: Numbers):
  Float64Array {
  const r = k.ok(6, [pumpRow(p), w], [w.length])
  return r.out[0] as Float64Array
}

export interface Compression {
  peakGain: number; peakOmega: number; bandwidth: number | null
  gbp: number | null; p1: number | null
}

export function compression(
  k: Kernel, p: Pump, omegaSignal: number, offset: number,
  kerr: readonly [number, number, number, number], kind: 0 | 1 | 2
): Compression {
  const r = k.ok(7, [
    pumpRow(p), [omegaSignal, offset, ...kerr], [kind]
  ], [1, 1])
  const o = r.out[0]
  const u = r.out[1]
  return {
    peakGain: at(o, 0), peakOmega: at(o, 1),
    bandwidth: at(u, 0) ? at(o, 2) : null,
    gbp: at(u, 0) ? at(o, 3) : null,
    p1: at(u, 1) ? at(o, 4) : null
  }
}

export interface Stage { n: number; pout: number; heat: number }

export function chain(
  k: Kernel, f: number, Tin: number, pin: number, duty: number,
  stages: readonly { T: number; dB: number }[]
): Stage[] {
  const r = k.ok(8, [
    [f, Tin, pin, duty], stages.flatMap(s => [s.T, s.dB])
  ], [stages.length])
  const o = r.out[0]
  return stages.map((_, i) => ({
    n: at(o, 3 * i), pout: at(o, 3 * i + 1), heat: at(o, 3 * i + 2)
  }))
}

// Equilibrium occupation, as a lossless stage at T.
export function occupation(k: Kernel, f: number, T: number):
  number {
  const s = chain(k, f, T, 0, 0, [{ T, dB: 0 }])
  return (s[0] as Stage).n
}

export interface Registration {
  H: Float64Array; Hinv: Float64Array; cond: number
  // Rows of x_nm, y_nm, sigmaMax_nm.
  points: Float64Array
}

export function register(
  k: Kernel, marks: Numbers, points: Numbers, sigmaPx: number,
  placementNm: number
): Registration {
  const r = k.ok(9, [marks, points, [sigmaPx, placementNm]],
    [1, 1, points.length / 2, 1])
  return {
    H: r.out[0] as Float64Array, Hinv: r.out[1] as Float64Array,
    points: r.out[2] as Float64Array, cond: at(r.out[3], 0)
  }
}

export interface RouteInput {
  x0: number; y0: number; step: number; nx: number; ny: number
  sx: number; sy: number; tx: number; ty: number
  edges: Uint8Array; near: Uint8Array
}

export interface Route {
  found: boolean
  nodes: Int32Array; cost: number; expanded: number
  // Node index where the best partial path stopped, or -1.
  blocked: number
}

export function route(k: Kernel, i: RouteInput): Route {
  const cap = Math.min(i.nx * i.ny, 500000)
  const r = k.call(10, [
    [i.x0, i.y0, i.step, i.nx, i.ny, i.sx, i.sy, i.tx, i.ty],
    i.edges, i.near, [4096, 0]
  ], [cap, 1, 1])
  if (r.status !== 0 && r.status !== 7) {
    throw new KernelError('ROUTE', r.status, r)
  }
  const b = at(r.out[2], 1)
  return {
    found: r.status === 0, nodes: r.out[0] as Int32Array,
    cost: at(r.out[1], 0), expanded: at(r.out[2], 0),
    blocked: b === 0xffffffff ? -1 : b
  }
}

export interface Outline { xy: Int32Array; length: number }

export function outline(
  k: Kernel, path: Numbers, width: number, grid: number,
  chamfer: number
): Outline {
  const r = k.ok(11, [path, [width, grid, chamfer]],
    [2 * path.length, 1])
  return { xy: r.out[0] as Int32Array, length: at(r.out[1], 0) }
}

export interface Pairs {
  // Rows of class, needsExact.
  cls: Uint32Array; d2: Float64Array
}

export function pairs(k: Kernel, rows: Numbers): Pairs {
  const n = rows.length / 9
  const r = k.ok(12, [rows], [n, n])
  return {
    cls: r.out[0] as Uint32Array, d2: r.out[1] as Float64Array
  }
}

export interface CircleFit {
  f0: number; Ql: number; Qex: number | null; Qi: number | null
  ke: number | null; ki: number | null; tau: number
  theta: number; Br: number; Bi: number; m: number; Cr: number
  Ci: number; rms: number; corr: number
  covFit: Float64Array; covOut: Float64Array; curve: Float64Array
  gates: number; warnings: number; status: number
}

export function circleInput(
  rows: Numbers, prior: readonly [number, number] | null,
  robust = false
): Numbers[] {
  return [
    rows, prior ?? [0, 0], [prior ? 1 : 0, robust ? 1 : 0]
  ]
}

export function circleCapacity(rows: Numbers): number[] {
  return [1, 1, 1, rows.length / 3, 1]
}

export function circleResult(r: Reply): CircleFit {
  if (r.status !== 0 && !(r.status === 3 && r.out[0])) {
    throw new KernelError('CIRCLE', r.status, r)
  }
  const o = r.out[0]
  const v = at(r.out[4], 0)
  const opt = (i: number): number | null =>
    v & (1 << i) ? at(o, i) : null
  return {
    f0: at(o, 0), Ql: at(o, 1), Qex: opt(2), Qi: opt(3),
    ke: opt(4), ki: opt(5), tau: at(o, 6), theta: at(o, 7),
    Br: at(o, 8), Bi: at(o, 9), m: at(o, 10), Cr: at(o, 11),
    Ci: at(o, 12), rms: at(o, 13), corr: at(o, 14),
    covFit: r.out[1] as Float64Array,
    covOut: r.out[2] as Float64Array,
    curve: r.out[3] as Float64Array,
    gates: r.detail, warnings: r.warnings, status: r.status
  }
}

export function fitCircle(
  k: Kernel, rows: Numbers,
  prior: readonly [number, number] | null = null, robust = false
): CircleFit {
  return circleResult(k.call(13, circleInput(rows, prior, robust),
    circleCapacity(rows)))
}

export function agmK(k: Kernel, x: Numbers): Float64Array {
  return k.ok(14, [x], [x.length]).out[0] as Float64Array
}

export interface Budget {
  // Escape fraction, the weak-pump limit of the ratio below.
  eta: number
  // Vacuum sideband entanglement rate over g, and its limit at
  // the oscillation threshold.
  ratio: number
  atThreshold: number
  Rext: number
}

// One tuned pumped mode with passive vacuum baths (PRA).  The
// kernel has no op for it, so this is the only copy.
export function vacuumBudget(
  ke: number, ki: number, g: number
): Budget | null {
  const kappa = ke + ki
  if (!(kappa > 0) || !(g >= 0) || !(g < kappa / 2)) return null
  const b = kappa / 2 + g
  const d = Math.hypot(kappa / 2 - g, Math.sqrt(2 * ki * g))
  const ratio = ke / (b + d)
  return {
    eta: ke / kappa, ratio, atThreshold: 1 - Math.sqrt(ki / kappa),
    Rext: g * ratio
  }
}

// Depth that gives one sheet inductance through a local London
// film, sheet = mu0 depth / tanh(t / depth).  Monotone bisection,
// used only to fill a material table for another solver.
export function londonDepth(sheet: number, t: number):
  number | null {
  const mu0 = 1.25663706127e-6
  if (!(sheet > 0) || !(t > 0)) return null
  let lo = 0
  let hi = Math.max(t, sheet / mu0, Math.sqrt(sheet * t / mu0)) * 2
  for (let i = 0; i < 200 && hi - lo > 1e-15 * hi; i++) {
    const x = (lo + hi) / 2
    if (mu0 * x / Math.tanh(t / x) < sheet) lo = x
    else hi = x
  }
  return (lo + hi) / 2
}
