// Ops 4 and 5.  Exact terminated quarter wave, complex pole and
// dissipation partition.  No small-resistance expansion.
import {
  inp, inCount, outp, outCap, publish, f, setF, u, setU, fail,
  warn, finite, DOMAIN, NOCONV, NOMODE, SINGULAR, CAPACITY, OK,
  W_APPROX, W_PARTIAL
} from './abi'
import { PI, HBAR, PHIB, glNode, glWeight } from './math'
import {
  CR, CI, cset, cmul, cdiv, cexp, cabs, norm2
} from './complex'

// Line and load of the current job.
let Z: f64 = 0
let V: f64 = 0
let AL: f64 = 0
let LEN: f64 = 0
let R0: f64 = 0
let LB: f64 = 0
let CC: f64 = 0
let RC: f64 = 0
let LL: f64 = 0
let LJ: f64 = 0
let CJ: f64 = 0
let GP: f64 = 0
let D2: f64 = 0
let D3: f64 = 0
let LST: f64 = 0
let CGT: f64 = 0
let CGB: f64 = 0
let CG0: f64 = 0
let GG: f64 = 0
let TOPO: i32 = 0

// Current pole and the reference angular frequency.
let SR: f64 = 0
let SI: f64 = 0
let WREF: f64 = 0
let WHY: u32 = 0

const SHORT: i32 = 0
const JJ: i32 = 1
const STRIP: i32 = 2
const OPEN: i32 = 3

function readLine(p: usize): i32 {
  Z = f(p, 0)
  V = f(p, 1)
  AL = f(p, 2)
  LEN = f(p, 3)
  R0 = f(p, 4)
  LB = f(p, 5)
  CC = f(p, 6)
  if (!(Z > 0)) return 1
  if (!(V > 0)) return 2
  if (!(AL >= 0)) return 3
  if (!(LEN >= 0)) return 4
  if (!(R0 > 0)) return 5
  if (!(LB >= 0)) return 6
  if (!(CC > 0)) return 7
  return 0
}

function readLoad(p: usize, topology: u32): i32 {
  if (topology > 3) return 20
  TOPO = topology
  RC = f(p, 0)
  LL = f(p, 1)
  LJ = f(p, 2)
  CJ = f(p, 3)
  GP = f(p, 4)
  D2 = f(p, 5)
  D3 = f(p, 6)
  LST = f(p, 7)
  CGT = f(p, 8)
  CGB = f(p, 9)
  CG0 = f(p, 10)
  GG = f(p, 11)
  for (let i = 0; i < 12; i++) {
    if (i == 5 || i == 6) continue
    if (!(f(p, i) >= 0)) return 8 + i
  }
  if (TOPO == JJ && !(LJ > 0)) return 10
  if (TOPO == STRIP && !(LST > 0)) return 15
  if (CGT > 0 && !(CGB + CG0 > 0 || GG > 0)) {
    // A floating gate that sees only T carries no current.
    CGT = 0
  }
  return 0
}

// Voltage ratio Vg/Vt of the gate node, in CR, CI.
function gateRatio(sr: f64, si: f64): void {
  if (CGT == 0) return cset(0, 0)
  const c = CGT + CGB + CG0
  cdiv(sr * CGT, si * CGT, sr * c + GG, si * c)
}

// Admittance of the junction branch at T.
function yBranch(sr: f64, si: f64): void {
  let yr = GP
  let yi: f64 = 0
  if (TOPO == JJ) {
    yr += sr * CJ
    yi += si * CJ
    cdiv(1, 0, sr * LJ, si * LJ)
  } else cdiv(1, 0, sr * LST, si * LST)
  yr += CR
  yi += CI
  if (CGT > 0) {
    // Ytt (1 - Ytt/Ygg)
    gateRatio(sr, si)
    cmul(sr * CGT, si * CGT, 1 - CR, -CI)
    yr += CR
    yi += CI
  }
  cset(yr, yi)
}

// Far-end reflection.  Multiplied through by the admittance so a
// vanishing branch admittance stays regular.
function farEnd(sr: f64, si: f64): void {
  if (TOPO == SHORT) return cset(-1, 0)
  if (TOPO == OPEN) return cset(1, 0)
  yBranch(sr, si)
  const yr = CR
  const yi = CI
  const xr = RC + sr * LL
  const xi = si * LL
  cmul(xr - Z, xi, yr, yi)
  const nr = CR + 1
  const ni = CI
  cmul(xr + Z, xi, yr, yi)
  cdiv(nr, ni, CR + 1, CI)
}

// Near-end reflection looking out through coupler and port.
function nearEnd(sr: f64, si: f64): void {
  const tr = sr * CC
  const ti = si * CC
  cmul(sr * LB, si * LB, tr, ti)
  const qr = CR + 1
  const qi = CI
  cdiv(
    (R0 - Z) * tr + qr, (R0 - Z) * ti + qi,
    (R0 + Z) * tr + qr, (R0 + Z) * ti + qi
  )
}

// re rL exp(-2 gamma l).  1 minus this vanishes at a pole.
function loop(sr: f64, si: f64): void {
  nearEnd(sr, si)
  const ar = CR
  const ai = CI
  farEnd(sr, si)
  cmul(ar, ai, CR, CI)
  const br = CR
  const bi = CI
  cexp(-2 * (AL + sr / V) * LEN, -2 * si / V * LEN)
  cmul(br, bi, CR, CI)
}

// Wrapped round-trip phase on the real frequency axis.
@inline
function phaseAt(w: f64): f64 {
  loop(0, w)
  return Math.atan2(CI, CR)
}

function residual(sr: f64, si: f64): f64 {
  loop(sr, si)
  return cabs(1 - CR, CI)
}

// First descending zero of the round-trip phase above w0.
function scan(from: f64): f64 {
  let top = 2 * WREF
  if (TOPO == JJ && CJ > 0) {
    top = Math.min(top, 0.999 / Math.sqrt(LJ * CJ))
  }
  const low = 0.25 * WREF
  if (!(top > low)) return 0
  const step = (top - low) / 256
  let a = low
  let pa = phaseAt(a)
  for (let i = 1; i <= 256; i++) {
    const b = low + step * <f64>i
    const pb = phaseAt(b)
    if (a >= from && pa > 0 && pb <= 0 && pa - pb < PI) {
      let lo = a
      let hi = b
      for (let k = 0; k < 60; k++) {
        const m = 0.5 * (lo + hi)
        if (phaseAt(m) > 0) lo = m
        else hi = m
        if (hi - lo < 1e-9 * WREF) break
      }
      return 0.5 * (lo + hi)
    }
    a = b
    pa = pb
  }
  return 0
}

// Damped Newton from (SR, SI) on 1 - loop(s).
function newton(): bool {
  const h = 1e-6 * WREF
  let r = residual(SR, SI)
  for (let i = 0; i < 24; i++) {
    if (r < 1e-14) break
    loop(SR, SI + h)
    const pr = CR
    const pi = CI
    loop(SR, SI - h)
    // dF/ds = -(dG)/(2 i h)
    cdiv(pr - CR, pi - CI, 0, -2 * h)
    const dr = CR
    const di = CI
    loop(SR, SI)
    cdiv(1 - CR, -CI, dr, di)
    const sr = CR
    const si = CI
    let t = 1.0
    let ok = false
    for (let k = 0; k < 13; k++) {
      const q = residual(SR - t * sr, SI - t * si)
      if (q < r) {
        SR -= t * sr
        SI -= t * si
        r = q
        ok = true
        break
      }
      t *= 0.5
    }
    if (!ok) break
  }
  return r < 1e-10
}

// Pole nearest the phase zero w.  Sets WHY on a lost mode.
function poleAt(w: f64): bool {
  nearEnd(0, w)
  const ar = CR
  const ai = CI
  farEnd(0, w)
  cmul(ar, ai, CR, CI)
  const m = cabs(CR, CI)
  if (m < 1e-6) {
    WHY = 1
    return false
  }
  const gr = CR
  const gi = CI
  const h = 1e-6 * WREF
  nearEnd(0, w + h)
  const br = CR
  const bi = CI
  farEnd(0, w + h)
  cmul(br, bi, CR, CI)
  const pr = CR
  const pi = CI
  nearEnd(0, w - h)
  const cr = CR
  const ci = CI
  farEnd(0, w - h)
  cmul(cr, ci, CR, CI)
  cdiv((pr - CR) / (2 * h), (pi - CI) / (2 * h), gr, gi)
  const tau = 2 * LEN / V - CI
  if (!(tau > 0)) {
    WHY = 2
    return false
  }
  SR = (Math.log(m) - 2 * AL * LEN) / tau
  SI = w
  if (!newton()) {
    WHY = 4
    return false
  }
  return true
}

function quality(): bool {
  if (!(SI > 0) || !(SR <= 0)) {
    WHY = 4
    return false
  }
  if (SI < -10 * SR) {
    WHY = 3
    return false
  }
  return true
}

function solve(): bool {
  WHY = 4
  const w = scan(0)
  if (w == 0) {
    phaseAt(WREF)
    nearEnd(0, WREF)
    const a = cabs(CR, CI)
    farEnd(0, WREF)
    if (a * cabs(CR, CI) < 1e-6) WHY = 1
    return false
  }
  return poleAt(w) && quality()
}

// Continue from the last pole, falling back to a fresh scan.
function follow(): bool {
  const r = SR
  const i = SI
  if (i > 0 && newton()) {
    if (Math.abs(SI - i) < 0.1 * i && SR <= 0 && SR > -0.1 * SI) {
      return true
    }
  }
  SR = r
  SI = i
  return solve()
}

// A second zero within five linewidths spoils the single mode.
function neighbor(): bool {
  const r = SR
  const i = SI
  const w = scan(i + 0.01 * WREF)
  let near = false
  if (w > 0 && poleAt(w)) {
    near = Math.abs(SI - i) < -10 * r
  }
  SR = r
  SI = i
  return near
}

function miss(l: f64, ft: f64, first: bool): f64 {
  LEN = l
  const ok = first ? solve() : follow()
  return ok ? SI / (2 * PI) - ft : NaN
}

function synthesize(
  ft: f64, lo0: f64, hi0: f64, step: f64
): i32 {
  farEnd(0, WREF)
  let a = Math.atan2(CI, CR)
  if (a <= 0) a += 2 * PI
  nearEnd(0, WREF)
  a += Math.atan2(CI, CR)
  let l = V * a / (2 * WREF)
  if (!(l > 0)) return fail(DOMAIN, 24)
  let lo = lo0
  let hi = hi0
  l = Math.min(hi, Math.max(lo, l))
  let y = miss(l, ft, true)
  if (!finite(y)) return fail(NOMODE, WHY)
  let l0: f64 = 0
  let y0: f64 = 0
  let have = false
  for (let i = 0; i < 40; i++) {
    if (Math.abs(y) < 1e-3) break
    if (y > 0) lo = l
    else hi = l
    let x = have && y != y0
      ? l - y * (l - l0) / (y - y0) : l * (1 + y / ft)
    if (!(x > lo && x < hi)) {
      // The target may lie beyond a legal end.
      const edge = y > 0 ? hi : lo
      const ye = miss(edge, ft, false)
      if (!finite(ye)) return fail(NOMODE, WHY)
      if (ye == 0 || ye > 0 == y > 0) {
        l = edge
        warn(W_PARTIAL)
        break
      }
      x = 0.5 * (lo + hi)
    }
    l0 = l
    y0 = y
    have = true
    if (Math.abs(x - l) < 1e-15) break
    l = x
    y = miss(l, ft, false)
    if (!finite(y)) return fail(NOMODE, WHY)
  }
  if (step > 0) {
    const k = Math.floor((l - lo0) / step + 1e-9)
    const a0 = lo0 + k * step
    const b0 = a0 + step
    const ya = miss(a0, ft, false)
    if (!finite(ya)) return fail(NOMODE, WHY)
    l = a0
    if (b0 <= hi0 * (1 + 1e-12)) {
      const yb = miss(b0, ft, false)
      if (finite(yb) && Math.abs(yb) < Math.abs(ya)) l = b0
    }
  }
  LEN = l
  return OK
}

export function opMode(): i32 {
  const bad = readLine(inp(0))
  if (bad) return fail(DOMAIN, bad)
  const op = inp(2)
  const bl = readLoad(inp(1), u(op, 0))
  if (bl) return fail(DOMAIN, bl)
  const action = u(op, 1)
  if (action > 1) return fail(DOMAIN, 21)
  const t = inp(3)
  const ft = f(t, 0)
  if (!(ft > 0)) return fail(DOMAIN, 22)
  WREF = 2 * PI * ft
  if (action == 1) {
    const lo = f(t, 1)
    const hi = f(t, 2)
    if (!(lo > 0 && hi >= lo)) return fail(DOMAIN, 23)
    if (!(f(t, 3) >= 0)) return fail(DOMAIN, 25)
    const s = synthesize(ft, lo, hi, f(t, 3))
    if (s != OK) return s
  } else if (!(LEN > 0)) return fail(DOMAIN, 4)
  if (!solve()) return fail(NOMODE, WHY)
  if (neighbor()) return fail(NOMODE, 5)
  if (TOPO == JJ && CJ > 0) {
    if (SI * Math.sqrt(LJ * CJ) > 0.5) return fail(NOMODE, 6)
  }
  return partition()
}

// Accumulators of one quadrature panel pair.
let IV: f64 = 0
let II: f64 = 0

function integrate(qr: f64, qi: f64, parts: i32): void {
  const ga = AL + SR / V
  const gb = SI / V
  IV = 0
  II = 0
  const w = LEN / <f64>parts
  for (let k = 0; k < parts; k++) {
    for (let i = 0; i < 32; i++) {
      const x = w * (<f64>k + 0.5 * (1 + glNode(i)))
      cexp(-ga * x, -gb * x)
      const ar = CR
      const ai = CI
      cexp(ga * x, gb * x)
      cmul(qr, qi, CR, CI)
      const g = 0.5 * w * glWeight(i)
      IV += g * norm2(ar + CR, ai + CI)
      II += g * norm2(ar - CR, ai - CI)
    }
  }
  II /= Z * Z
}

function partition(): i32 {
  farEnd(SR, SI)
  const rr = CR
  const ri = CI
  cexp(-2 * (AL + SR / V) * LEN, -2 * SI / V * LEN)
  cmul(rr, ri, CR, CI)
  const qr = CR
  const qi = CI
  let parts = 1
  integrate(qr, qi, parts)
  for (; parts < 16; ) {
    const v0 = IV
    const i0 = II
    parts *= 2
    integrate(qr, qi, parts)
    if (Math.abs(IV - v0) <= 1e-8 * IV &&
      Math.abs(II - i0) <= 1e-8 * II) break
  }
  const i02 = norm2((1 - qr) / Z, -qi / Z)
  const il2 = Math.exp(-2 * (AL + SR / V) * LEN) *
    norm2((1 - rr) / Z, -ri / Z)
  const s2 = norm2(SR, SI)
  let vj2: f64 = 0
  let ij2: f64 = 0
  let is2: f64 = 0
  let vg2: f64 = 0
  let vtg2: f64 = 0
  if (TOPO == JJ || TOPO == STRIP) {
    yBranch(SR, SI)
    vj2 = il2 / norm2(CR, CI)
    if (TOPO == JJ) ij2 = vj2 / (s2 * LJ * LJ)
    else is2 = vj2 / (s2 * LST * LST)
    gateRatio(SR, SI)
    vg2 = vj2 * norm2(CR, CI)
    vtg2 = vj2 * norm2(1 - CR, -CI)
  }
  const loaded = TOPO == JJ || TOPO == STRIP
  const pex = R0 * i02
  const pc = loaded ? RC * il2 : 0
  const pp = GP * vj2
  const pg = CGT > 0 ? GG * vg2 : 0
  const pl = AL * (Z * II + IV / Z)
  const sum = pex + pc + pp + pg + pl
  let mag = Z / V * II + LB * i02 + LST * is2 + LJ * ij2
  if (loaded) mag += LL * il2
  let el = IV / (Z * V) + i02 / (s2 * CC)
  if (TOPO == JJ) el += CJ * vj2
  if (CGT > 0) el += CGT * vtg2 + (CGB + CG0) * vg2
  const k = -2 * SR
  if (!(mag > 0) || !finite(sum)) return fail(SINGULAR, 4)
  if (sum > 0) {
    const e = Math.abs(2 * sum / (mag + el) - k)
    if (e > 1e-6 * k) return fail(NOCONV, 4)
  }
  const ke = sum > 0 ? k * pex / sum : 0
  const ki = sum > 0 ? k * (sum - pex) / sum : 0
  const o = outp(0)
  setF(o, 0, LEN)
  setF(o, 1, SI / (2 * PI))
  setF(o, 2, k)
  setF(o, 3, ke)
  setF(o, 4, ki)
  setF(o, 5, sum > 0 ? k * pc / sum : 0)
  setF(o, 6, k > 0 ? SI / k : 0)
  const hasEx = ke > 0
  const hasIn = ki > 1e-15 * k
  setF(o, 7, hasEx ? SI / ke : 0)
  setF(o, 8, hasIn ? SI / ki : 0)
  const jj = TOPO == JJ
  let K: f64 = 0
  if (jj) {
    const tot = mag / ij2
    const part = LJ / tot
    const z = Math.sqrt(HBAR * SI * part * LJ / 2) / PHIB
    const g3 = PHIB * D2 * z * z * z / (6 * HBAR)
    const g4 = PHIB * D3 * z * z * z * z / (24 * HBAR)
    K = 12 * (g4 - 5 * g3 * g3 / SI)
    setF(o, 9, tot)
    setF(o, 10, part)
    setF(o, 11, z)
    setF(o, 12, g3)
    setF(o, 13, g4)
    setF(o, 14, K)
    if (z > 0.2 || Math.abs(g3) > 0.01 * SI ||
      Math.abs(K) > 0.01 * SI) warn(W_APPROX)
  } else {
    for (let i = 9; i < 15; i++) setF(o, i, 0)
  }
  if (k > 0 && SI / k < 20) warn(W_APPROX)
  const w = outp(1)
  setU(w, 0, hasEx ? 1 : 0)
  setU(w, 1, hasIn ? 1 : 0)
  setU(w, 2, jj ? 1 : 0)
  setU(w, 3, jj && K != 0 ? 1 : 0)
  publish(0, 1)
  publish(1, 1)
  return OK
}

export function opReflect(): i32 {
  const bad = readLine(inp(0))
  if (bad) return fail(DOMAIN, bad)
  const bl = readLoad(inp(1), u(inp(2), 0))
  if (bl) return fail(DOMAIN, bl)
  const fs = inp(3)
  const m = inCount(3)
  if (outCap(0) < m) return fail(CAPACITY, 0)
  for (let i = 0; i < m; i++) {
    if (!(f(fs, i) > 0)) return fail(DOMAIN, 24 + i)
  }
  const o = outp(0)
  for (let i = 0; i < m; i++) {
    const w = 2 * PI * f(fs, i)
    farEnd(0, w)
    const rr = CR
    const ri = CI
    cexp(-2 * AL * LEN, -2 * w / V * LEN)
    cmul(rr, ri, CR, CI)
    const qr = CR
    const qi = CI
    // Everything below is multiplied by s Cc.
    const a = 1 - w * w * LB * CC
    const t = w * CC
    cmul(a, -R0 * t, 1 - qr, -qi)
    let nr = CR
    let ni = CI
    cmul(a, R0 * t, 1 - qr, -qi)
    const dr = CR
    const di = CI
    cmul(0, Z * t, 1 + qr, qi)
    nr += CR
    ni += CI
    cdiv(nr, ni, dr + CR, di + CI)
    if (!finite(CR) || !finite(CI)) return fail(SINGULAR, i)
    if (cabs(CR, CI) > 1 + 1e-10) return fail(SINGULAR, i)
    setF(o, 2 * i, CR)
    setF(o, 2 * i + 1, CI)
  }
  publish(0, m)
  return OK
}
