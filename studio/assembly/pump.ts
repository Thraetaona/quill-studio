// Ops 6 and 7.  Linearized signal and idler scattering and a
// fixed-pump detuning estimate of compression.  EW p. 4, F p. 5.
import {
  inp, inCount, outp, outCap, publish, f, setF, u, setU, fail,
  warn, finite, DOMAIN, UNSTABLE, CAPACITY, OK, W_APPROX,
  W_THRESH
} from './abi'
import { PI, HBAR } from './math'
import { CR, CI, cmul, cdiv, norm2 } from './complex'

let ks: f64 = 0
let ki: f64 = 0
let kes: f64 = 0
let kei: f64 = 0
let ds: f64 = 0
let di: f64 = 0
let gr: f64 = 0
let gi: f64 = 0
let psi: f64 = 0

// Signal and idler amplitudes of the last scattering solve.
let rr: f64 = 0
let ri: f64 = 0
let tr: f64 = 0
let ti: f64 = 0
let ms: f64 = 0

function read(p: usize): i32 {
  ks = f(p, 0)
  ki = f(p, 1)
  kes = f(p, 2)
  kei = f(p, 3)
  ds = f(p, 4)
  di = f(p, 5)
  gr = f(p, 6)
  gi = f(p, 7)
  psi = f(p, 8)
  if (!(ks > 0)) return 1
  if (!(ki > 0)) return 2
  if (!(kes >= 0 && kes <= ks * (1 + 1e-12))) return 3
  if (!(kei >= 0 && kei <= ki * (1 + 1e-12))) return 4
  return 0
}

// Distance to threshold, 1 at zero pump and 0 at oscillation.
function margin(a: f64, b: f64): f64 {
  const r = (a + b) / (ks + ki)
  const top = 0.25 * ks * ki * (1 + 4 * r * r)
  return 1 - norm2(gr, gi) / top
}

// Offset O with extra Kerr shifts za and zb on the two modes.
function scatter(O: f64, za: f64, zb: f64): void {
  const ai = O - ds - za
  const dq = O + di + zb
  const hr = 0.5 * ks
  const hi = 0.5 * ki
  cmul(hr, ai, hi, dq)
  const mr = CR - norm2(gr, gi)
  const mi = CI
  ms = norm2(mr, mi)
  cdiv(kes * hi, kes * dq, mr, mi)
  rr = 1 - CR
  ri = -CI
  const c = -Math.sqrt(kes * kei)
  cdiv(c * gr, c * gi, mr, mi)
  tr = CR
  ti = CI
}

function phased(): f64 {
  const c = Math.cos(2 * psi)
  const s = -Math.sin(2 * psi)
  return norm2(rr + tr * c - ti * s, ri + tr * s + ti * c)
}

export function opGain(): i32 {
  const bad = read(inp(0))
  if (bad) return fail(DOMAIN, bad)
  const m = inCount(1)
  if (outCap(0) < m) return fail(CAPACITY, 0)
  const s = margin(ds, di)
  if (s <= 1e-8) return fail(UNSTABLE, 7)
  if (s < 0.02) warn(W_THRESH)
  const w = inp(1)
  const o = outp(0)
  for (let i = 0; i < m; i++) {
    scatter(f(w, i), 0, 0)
    const a = Math.sqrt(norm2(rr, ri))
    const b = Math.sqrt(norm2(tr, ti))
    const q = 8 * i
    setF(o, q, rr)
    setF(o, q + 1, ri)
    setF(o, q + 2, tr)
    setF(o, q + 3, ti)
    setF(o, q + 4, a * a)
    setF(o, q + 5, phased())
    setF(o, q + 6, (a - b) * (a - b))
    setF(o, q + 7, (a + b) * (a + b))
  }
  publish(0, m)
  return OK
}

let KIND: u32 = 0

function power(O: f64): f64 {
  scatter(O, 0, 0)
  return KIND == 1 ? phased() : norm2(rr, ri)
}

function golden(a0: f64, b0: f64): f64 {
  const g = 0.6180339887498949
  let a = a0
  let b = b0
  let x = b - g * (b - a)
  let y = a + g * (b - a)
  let fx = power(x)
  let fy = power(y)
  for (let i = 0; i < 80; i++) {
    if (fx >= fy) {
      b = y
      y = x
      fy = fx
      x = b - g * (b - a)
      fx = power(x)
    } else {
      a = x
      x = y
      fx = fy
      y = a + g * (b - a)
      fy = power(y)
    }
    if (b - a < 2 * PI * 1e-3) break
  }
  return 0.5 * (a + b)
}

// Half-power crossing on one side of the peak.  NaN if none.
function crossing(peak: f64, half: f64, sign: f64): f64 {
  let d = 1e-8 * Math.min(ks, ki)
  let last: f64 = 0
  const far = 1e4 * (ks + ki)
  while (d < far) {
    if (power(peak + sign * d) <= half) {
      let lo = last
      let hi = d
      for (let i = 0; i < 200; i++) {
        const m = 0.5 * (lo + hi)
        if (power(peak + sign * m) > half) lo = m
        else hi = m
        if (hi - lo <= 2 * PI * 1e-3) break
      }
      return 0.5 * (lo + hi)
    }
    last = d
    d *= 2
  }
  return NaN
}

let kss: f64 = 0
let ksi: f64 = 0
let kis: f64 = 0
let kii: f64 = 0
let ws: f64 = 0
let OFF: f64 = 0

// Stored quanta per incident photon per second at shift z.
function quanta(z: f64): f64 {
  scatter(OFF, z, z)
  const dq = OFF + di + z
  const hi = 0.5 * ki
  if (KIND == 1) {
    const c = Math.cos(psi)
    const s = Math.sin(psi)
    // D exp(i psi) + g exp(-i psi)
    const xr = hi * c - dq * s + gr * c + gi * s
    const xi = hi * s + dq * c + gi * c - gr * s
    return kes * norm2(xr, xi) / ms
  }
  return kes * (norm2(hi, dq) + norm2(gr, gi)) / ms
}

function gainNow(): f64 {
  return KIND == 1 ? phased() : norm2(rr, ri)
}

// One scalar Kerr shift.  Power at the first 1 dB drop or NaN.
function scalarP1(): f64 {
  if (kss == 0) return NaN
  quanta(0)
  const g0 = gainNow()
  if (g0 < Math.pow(10, 0.3)) return NaN
  const g1 = g0 * Math.pow(10, -0.1)
  const sg = kss > 0 ? 1.0 : -1.0
  const k = Math.max(ks, ki)
  let z0: f64 = 0
  let p0: f64 = 0
  let z = 1e-8 * k
  while (z <= 10 * k) {
    if (margin(ds + sg * z, di + sg * z) <= 1e-8) return NaN
    const p = HBAR * ws * z / Math.abs(kss) / quanta(sg * z)
    const g = gainNow()
    if (!(p > p0)) return NaN
    if (g <= g1) {
      let lo = z0
      let hi = z
      let plo = p0
      let phi = p
      for (let i = 0; i < 64; i++) {
        const m = 0.5 * (lo + hi)
        const pm =
          HBAR * ws * m / Math.abs(kss) / quanta(sg * m)
        if (gainNow() > g1) {
          lo = m
          plo = pm
        } else {
          hi = m
          phi = pm
        }
        if (phi - plo <= 1e-7 * phi) break
      }
      return 0.5 * (plo + phi)
    }
    z0 = z
    p0 = p
    z *= 1.08
  }
  return NaN
}

// Two distinct modes.  Newton continuation in incident power.
let ZA: f64 = 0
let ZB: f64 = 0
let FA: f64 = 0
let FB: f64 = 0

function shifts(za: f64, zb: f64, p: f64): void {
  scatter(OFF, za, zb)
  const dq = OFF + di + zb
  const c = kes * p / (HBAR * ws * ms)
  const a = c * norm2(0.5 * ki, dq)
  const b = c * norm2(gr, gi)
  FA = za - kss * a - ksi * b
  FB = zb - kis * a - kii * b
}

function settle(p: f64): bool {
  const k = Math.max(ks, ki)
  const h = 1e-7 * k
  for (let i = 0; i < 30; i++) {
    shifts(ZA, ZB, p)
    const a = FA
    const b = FB
    const r = Math.hypot(a, b)
    if (r < 1e-12 * k) break
    shifts(ZA + h, ZB, p)
    const j0 = (FA - a) / h
    const j2 = (FB - b) / h
    shifts(ZA, ZB + h, p)
    const j1 = (FA - a) / h
    const j3 = (FB - b) / h
    const det = j0 * j3 - j1 * j2
    // The uncoupled Jacobian is one.  A fold drives it to zero.
    if (!(det > 1e-6)) return false
    const x = (a * j3 - b * j1) / det
    const y = (b * j0 - a * j2) / det
    let t = 1.0
    let ok = false
    for (let q = 0; q < 12; q++) {
      shifts(ZA - t * x, ZB - t * y, p)
      if (Math.hypot(FA, FB) < r) {
        ZA -= t * x
        ZB -= t * y
        ok = true
        break
      }
      t *= 0.5
    }
    if (!ok) return r < 1e-9 * k
  }
  return margin(ds + ZA, di + ZB) > 1e-8
}

function pairP1(): f64 {
  const big = Math.max(
    Math.max(Math.abs(kss), Math.abs(ksi)),
    Math.max(Math.abs(kis), Math.abs(kii))
  )
  if (big == 0) return NaN
  ZA = 0
  ZB = 0
  scatter(OFF, 0, 0)
  const g0 = norm2(rr, ri)
  if (g0 < Math.pow(10, 0.3)) return NaN
  const g1 = g0 * Math.pow(10, -0.1)
  const k = Math.max(ks, ki)
  const c = kes * (norm2(0.5 * ki, OFF + di) + norm2(gr, gi))
  let p = 1e-8 * k / big * HBAR * ws * ms / c
  let last: f64 = 0
  for (let i = 0; i < 400; i++) {
    const a0 = ZA
    const b0 = ZB
    if (!settle(p)) return NaN
    scatter(OFF, ZA, ZB)
    if (norm2(rr, ri) <= g1) {
      let lo = last
      let hi = p
      ZA = a0
      ZB = b0
      for (let j = 0; j < 64; j++) {
        const m = 0.5 * (lo + hi)
        if (!settle(m)) return NaN
        scatter(OFF, ZA, ZB)
        if (norm2(rr, ri) > g1) lo = m
        else hi = m
        if (hi - lo <= 1e-7 * hi) break
      }
      return 0.5 * (lo + hi)
    }
    if (Math.max(Math.abs(ZA), Math.abs(ZB)) > 10 * k) break
    last = p
    p *= 1.08
  }
  return NaN
}

export function opCompress(): i32 {
  const bad = read(inp(0))
  if (bad) return fail(DOMAIN, bad)
  const q = inp(1)
  ws = f(q, 0)
  OFF = f(q, 1)
  kss = f(q, 2)
  ksi = f(q, 3)
  kis = f(q, 4)
  kii = f(q, 5)
  KIND = u(inp(2), 0)
  if (KIND > 2) return fail(DOMAIN, 16)
  if (!(ws > 0)) return fail(DOMAIN, 10)
  const s = margin(ds, di)
  if (s <= 1e-8) return fail(UNSTABLE, 7)
  if (s < 0.02) warn(W_THRESH)
  const span = 10 * Math.max(Math.max(ks, ki),
    Math.max(Math.abs(ds), Math.abs(di)))
  const step = span / 512
  let at = 0
  let top: f64 = -1
  for (let i = -512; i <= 512; i++) {
    const y = power(step * <f64>i)
    // Prefer the offset nearest zero on an exact tie.
    if (y > top || (y == top && Math.abs(i) < Math.abs(at))) {
      top = y
      at = i
    }
  }
  let peak = golden(step * <f64>(at - 1), step * <f64>(at + 1))
  // Keep the grid offset unless the search found a real gain.
  const grid = step * <f64>at
  if (power(grid) * (1 + 1e-12) >= power(peak)) peak = grid
  const g = power(peak)
  const o = outp(0)
  setF(o, 0, g)
  setF(o, 1, peak)
  let bw: f64 = NaN
  if (g > 2) {
    const r = crossing(peak, 0.5 * g, 1)
    const l = crossing(peak, 0.5 * g, -1)
    bw = (r + l) / (2 * PI)
  }
  const p1 = KIND == 2 ? pairP1() : scalarP1()
  const hasBw = finite(bw)
  const hasP = finite(p1)
  setF(o, 2, hasBw ? bw : 0)
  setF(o, 3, hasBw ? bw * Math.sqrt(g) : 0)
  setF(o, 4, hasP ? p1 : 0)
  warn(W_APPROX)
  const w = outp(1)
  setU(w, 0, hasBw ? 1 : 0)
  setU(w, 1, hasP ? 1 : 0)
  publish(0, 1)
  publish(1, 1)
  return OK
}
