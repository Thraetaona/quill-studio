// Op 13.  One-port reflection circle fit.  The algebraic circle is
// P pp. 2-4.  The normalization is one-port, C = 2 Ql/Qex, so an
// S21 notch would differ by a factor of two.
// The solver is a pass machine.  Each call handles 2048 rows and
// returns MORE until the last pass is complete.
import {
  SCRATCH, resuming, inp, inCount, outp, outCap, publish, f, setF, u,
  setU, fail, warn, detail, finite, DOMAIN, NOCONV, NOINFO, CAPACITY,
  MORE, OK, W_FIT, W_WEAK
} from './abi'
import { PI, sortF, medianSorted } from './math'
import { polyRoots } from './roots'
import { qrRow, qrClear, qrSolve, solveDense } from './qr'

const XS: usize = SCRATCH + 65536
const WW: usize = XS + 524288
const ZZ: usize = WW + 1048576
const SS: usize = ZZ + 1048576

// Small arrays at the start of scratch.
const MO: usize = SCRATCH
const KH: usize = SCRATCH + 80
const NN: usize = SCRATCH + 160
const PO: usize = SCRATCH + 288
const RT: usize = SCRATCH + 328
const VE: usize = SCRATCH + 456
const RC: usize = SCRATCH + 1024
const RN: usize = SCRATCH + 1600
const RW: usize = SCRATCH + 2176
const R2: usize = SCRATCH + 2752
const PP: usize = SCRATCH + 3328
const PT: usize = SCRATCH + 3392
const ST: usize = SCRATCH + 3456
const BP: usize = SCRATCH + 3520
const RI: usize = SCRATCH + 3584
const JO: usize = SCRATCH + 4096
const TM: usize = SCRATCH + 4480

const P_PREP: i32 = 1
const P_EDGE: i32 = 2
const P_CAL: i32 = 3
const P_MOM: i32 = 4
const P_SCORE: i32 = 5
const P_PEAK: i32 = 6
const P_PHASE: i32 = 7
const P_PICK: i32 = 8
const P_SOLVE: i32 = 9
const P_FINAL: i32 = 10

let N: i32 = 0
let phase: i32 = 0
let cur: i32 = 0
let FM: f64 = 0
let FH: f64 = 0
let peak: f64 = 0
let gates: u32 = 0
let useLo: f64 = 0
let useHi: f64 = 0
let prior: bool = false
let robust: bool = false
let reweighted: bool = false

// Delay search.
let seed: f64 = 0
let stage: i32 = 0
let gk: i32 = 0
let gbest: f64 = 0
let gat: f64 = 0
let ga: f64 = 0
let gb: f64 = 0
let gx: f64 = 0
let gy: f64 = 0
let gfx: f64 = 0
let gfy: f64 = 0
let half: i32 = 0

// Current trial.
let D: f64 = 0
let br: f64 = 0
let bi: f64 = 0
let sl: f64 = 0
let s0: f64 = 0
let s1: f64 = 0
let s2: f64 = 0
let s3: f64 = 0
let s4: f64 = 0
let s5: f64 = 0
let s6: f64 = 0
let cx: f64 = 0
let cy: f64 = 0
let rad: f64 = 0
let score: f64 = 0
let at: i32 = 0

// Starts and damped solve.
let start: i32 = 0
let sse: f64 = 0
let sseT: f64 = 0
let lam: f64 = 0
let tries: i32 = 0
let calm: i32 = 0
let first: bool = false
let x0a: f64 = 0
let b0a: f64 = 0
let bestSse: f64 = 0
let bestD0: f64 = 0
let haveBest: bool = false
let sse0: f64 = 0
let delay0: f64 = 0
let huber: f64 = 0
let settled: bool = false

function yr(i: i32): f64 {
  return f(inp(0), 3 * i + 1)
}

function yi(i: i32): f64 {
  return f(inp(0), 3 * i + 2)
}

function go(p: i32): void {
  phase = p
  cur = 0
  s0 = 0
  s1 = 0
  s2 = 0
  s3 = 0
  s4 = 0
  s5 = 0
  s6 = 0
  if (p == P_MOM) memory.fill(MO, 0, 160)
  if (p == P_PHASE) {
    qrClear(RN, 3)
    sseT = 0
  }
  if (p == P_SOLVE || p == P_FINAL) {
    qrClear(RN, 8)
    sseT = 0
  }
}

// Compensated accumulation into slot k.
function acc(k: i32, v: f64): void {
  const y = v - f(KH, k)
  const s = f(MO, k)
  const t = s + y
  setF(KH, k, t - s - y)
  setF(MO, k, t)
}

function prepRows(a: i32, b: i32): i32 {
  const p = inp(0)
  for (let i = a; i < b; i++) {
    const x = f(p, 3 * i)
    if (!(x > 0)) return fail(DOMAIN, 3 * i + 1)
    if (i > 0 && !(x > f(p, 3 * i - 3))) {
      return fail(DOMAIN, 3 * i + 1)
    }
    setF(XS, i, (x - FM) / FH)
    peak = Math.max(peak, Math.hypot(yr(i), yi(i)))
  }
  return OK
}

@inline
function outer(i: i32): bool {
  return Math.abs(f(XS, i)) > 0.8
}

function prepDone(): i32 {
  if (!(peak > 0)) return fail(NOINFO, 1)
  let k = 0
  let widest: f64 = 0
  for (let i = 0; i + 1 < N; i++) {
    const dx = f(XS, i + 1) - f(XS, i)
    widest = Math.max(widest, dx)
    if (!outer(i) || !outer(i + 1)) continue
    if (f(XS, i) < 0 && f(XS, i + 1) > 0) continue
    const a = yr(i)
    const b = yi(i)
    const c = yr(i + 1)
    const d = yi(i + 1)
    const re = c * a + d * b
    const im = d * a - c * b
    if (re == 0 && im == 0) continue
    setF(SS, k++, -Math.atan2(im, re) / dx)
  }
  if (k < 8) return fail(NOINFO, 2)
  sortF(SS, k)
  seed = medianSorted(SS, k)
  if (prior) {
    useLo = 2 * PI * FH * f(inp(1), 0)
    useHi = 2 * PI * FH * f(inp(1), 1)
    const most = Math.max(Math.abs(useLo), Math.abs(useHi))
    if (most * widest >= PI) return fail(NOINFO, 3)
    seed = Math.min(useHi, Math.max(useLo, seed))
  } else {
    useLo = -Infinity
    useHi = Infinity
    // More than a quarter turn per point cannot exclude an alias.
    if (Math.abs(seed) * widest > 0.5 * PI) gates |= 2048
    if (seed < -0.5) gates |= 2048
  }
  stage = 0
  gk = 0
  gbest = Infinity
  gat = seed
  trial(seed - 0.5)
  return OK
}

function trial(d: f64): void {
  D = Math.min(useHi, Math.max(useLo, d))
  go(P_EDGE)
}

function edgeRows(a: i32, b: i32): void {
  for (let i = a; i < b; i++) {
    const x = f(XS, i)
    const c = Math.cos(D * x)
    const s = Math.sin(D * x)
    const p = yr(i) * c - yi(i) * s
    const q = yr(i) * s + yi(i) * c
    setF(WW, 2 * i, p)
    setF(WW, 2 * i + 1, q)
    if (!outer(i)) continue
    s0 += 1
    s1 += p
    s2 += q
    s3 += x
    s4 += x * x
    s5 += x * p
    s6 += x * q
  }
}

function edgeDone(): void {
  br = s1 / s0
  bi = s2 / s0
  sl = 0
  const b2 = br * br + bi * bi
  if (b2 < 1e-24 * peak * peak) {
    scoreDone(Infinity)
    return
  }
  const mx = s3 / s0
  const sx = s4 - s0 * mx * mx
  const p = s5 - mx * s1
  const q = s6 - mx * s2
  if (sx > 0) sl = (p * br + q * bi) / b2 / sx
  sl = Math.min(0.1, Math.max(-0.1, sl))
  go(P_CAL)
}

function calRows(a: i32, b: i32): void {
  const b2 = br * br + bi * bi
  for (let i = a; i < b; i++) {
    const g = b2 * (1 + sl * f(XS, i))
    const p = f(WW, 2 * i)
    const q = f(WW, 2 * i + 1)
    const x = (p * br + q * bi) / g
    const y = (q * br - p * bi) / g
    setF(ZZ, 2 * i, x)
    setF(ZZ, 2 * i + 1, y)
    s0 += x
    s1 += y
  }
}

function calDone(): void {
  cx = s0 / N
  cy = s1 / N
  go(P_MOM)
}

// Raw moments about the centroid, scaled afterwards.
function momRows(a: i32, b: i32): void {
  for (let i = a; i < b; i++) {
    const x = f(ZZ, 2 * i) - cx
    const y = f(ZZ, 2 * i + 1) - cy
    const z = x * x + y * y
    acc(0, z * z)
    acc(1, z * x)
    acc(2, z * y)
    acc(3, z)
    acc(4, x * x)
    acc(5, x * y)
    acc(6, x)
    acc(7, y * y)
    acc(8, y)
  }
}

@inline
function slot(i: i32, j: i32): f64 {
  return f(NN, 4 * i + j)
}

function put(i: i32, j: i32, v: f64): void {
  setF(NN, 4 * i + j, v)
  setF(NN, 4 * j + i, v)
}

// Constraint form B^2 + C^2 - 4 A D.
function form(i: i32, j: i32): f64 {
  if ((i == 0 && j == 3) || (i == 3 && j == 0)) return -2
  return i == j && (i == 1 || i == 2) ? 1 : 0
}

// det(M - lambda T) by 24 signed permutations.
function detPoly(): void {
  memory.fill(PO, 0, 40)
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 4; b++) {
      if (b == a) continue
      for (let c = 0; c < 4; c++) {
        if (c == a || c == b) continue
        const d = 6 - a - b - c
        let inv = 0
        if (a > b) inv++
        if (a > c) inv++
        if (a > d) inv++
        if (b > c) inv++
        if (b > d) inv++
        if (c > d) inv++
        memory.fill(TM, 0, 40)
        setF(TM, 0, inv & 1 ? -1 : 1)
        times(slot(0, a), -form(0, a))
        times(slot(1, b), -form(1, b))
        times(slot(2, c), -form(2, c))
        times(slot(3, d), -form(3, d))
        for (let k = 0; k < 5; k++) {
          setF(PO, k, f(PO, k) + f(TM, k))
        }
      }
    }
  }
}

function times(p: f64, q: f64): void {
  for (let k = 4; k > 0; k--) {
    setF(TM, k, f(TM, k) * p + f(TM, k - 1) * q)
  }
  setF(TM, 0, f(TM, 0) * p)
}

// Null vector from the largest column of the adjugate.
function nullVector(l: f64): bool {
  const E = TM
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      setF(E, 4 * i + j, slot(i, j) - l * form(i, j))
    }
  }
  let top: f64 = 0
  for (let k = 0; k < 4; k++) {
    let m: f64 = 0
    for (let i = 0; i < 4; i++) {
      const c = minor(E, k, i) * ((k + i) & 1 ? -1.0 : 1.0)
      setF(VE, 4 + i, c)
      m += c * c
    }
    if (m > top) {
      top = m
      memory.copy(VE, VE + 32, 32)
    }
  }
  if (!(top > 0)) return false
  const r = 1 / Math.sqrt(top)
  for (let i = 0; i < 4; i++) setF(VE, i, f(VE, i) * r)
  let size: f64 = 0
  let left: f64 = 0
  for (let i = 0; i < 4; i++) {
    let s: f64 = 0
    for (let j = 0; j < 4; j++) {
      s += f(E, 4 * i + j) * f(VE, j)
      size = Math.max(size, Math.abs(f(E, 4 * i + j)))
    }
    left = Math.max(left, Math.abs(s))
  }
  if (!(left <= 1e-7 * size)) return false
  const a = f(VE, 0)
  const t = f(VE, 1) * f(VE, 1) + f(VE, 2) * f(VE, 2) -
    4 * a * f(VE, 3)
  if (!(t > 0)) return false
  const q = 1 / Math.sqrt(t)
  for (let i = 0; i < 4; i++) setF(VE, i, f(VE, i) * q)
  return Math.abs(f(VE, 0)) > 1e-10
}

function minor(E: usize, r: i32, c: i32): f64 {
  const a = r == 0 ? 1 : 0
  const b = r <= 1 ? 2 : 1
  const d = r <= 2 ? 3 : 2
  const x = c == 0 ? 1 : 0
  const y = c <= 1 ? 2 : 1
  const z = c <= 2 ? 3 : 2
  return f(E, 4 * a + x) * (f(E, 4 * b + y) * f(E, 4 * d + z) -
    f(E, 4 * b + z) * f(E, 4 * d + y)) -
    f(E, 4 * a + y) * (f(E, 4 * b + x) * f(E, 4 * d + z) -
    f(E, 4 * b + z) * f(E, 4 * d + x)) +
    f(E, 4 * a + z) * (f(E, 4 * b + x) * f(E, 4 * d + y) -
    f(E, 4 * b + y) * f(E, 4 * d + x))
}

function momDone(): void {
  const m: f64 = N
  const r2 = f(MO, 3) / m
  if (!(r2 > 0)) {
    scoreDone(Infinity)
    return
  }
  const s = 1 / Math.sqrt(r2)
  const q = s * s
  put(0, 0, f(MO, 0) / m * q * q)
  put(0, 1, f(MO, 1) / m * q * s)
  put(0, 2, f(MO, 2) / m * q * s)
  put(0, 3, f(MO, 3) / m * q)
  put(1, 1, f(MO, 4) / m * q)
  put(1, 2, f(MO, 5) / m * q)
  put(1, 3, f(MO, 6) / m * s)
  put(2, 2, f(MO, 7) / m * q)
  put(2, 3, f(MO, 8) / m * s)
  put(3, 3, 1)
  detPoly()
  let big: f64 = 0
  for (let k = 0; k < 5; k++) {
    big = Math.max(big, Math.abs(f(PO, k)))
  }
  let ok = false
  if (big > 0) {
    let lead = 0
    for (let k = 0; k < 5; k++) {
      const v = f(PO, k) / big
      if (Math.abs(v) < 1e-14 && k == 4) setF(PO, k, 0)
      else {
        setF(PO, k, v)
        if (Math.abs(v) >= 1e-14) lead = k
      }
    }
    let bound: f64 = 1
    for (let k = 0; k < lead; k++) {
      bound = Math.max(bound,
        1 + Math.abs(f(PO, k) / f(PO, lead)))
    }
    // Rounding can push a noiseless root just below zero.
    const n = polyRoots(PO, lead, -1e-11, bound, RT)
    for (let k = 0; k < n && !ok; k++) {
      ok = nullVector(Math.max(0, f(RT, k)))
    }
  }
  if (ok) {
    const a = f(VE, 0)
    const x = -f(VE, 1) / (2 * a)
    const y = -f(VE, 2) / (2 * a)
    cx += x / s
    cy += y / s
    rad = 1 / (2 * Math.abs(a)) / s
  } else {
    // Algebraic start only.  The complex solve decides the result.
    const A = TM
    setF(A, 0, 4 * slot(1, 1))
    setF(A, 1, 4 * slot(1, 2))
    setF(A, 2, 2 * slot(1, 3))
    setF(A, 3, 2 * slot(0, 1))
    setF(A, 4, 4 * slot(1, 2))
    setF(A, 5, 4 * slot(2, 2))
    setF(A, 6, 2 * slot(2, 3))
    setF(A, 7, 2 * slot(0, 2))
    setF(A, 8, 2 * slot(1, 3))
    setF(A, 9, 2 * slot(2, 3))
    setF(A, 10, 1)
    setF(A, 11, slot(0, 3))
    if (solveDense(A, 3, 1) < 1e-12) {
      scoreDone(Infinity)
      return
    }
    const x = f(A, 3)
    const y = f(A, 7)
    rad = Math.sqrt(Math.max(0, f(A, 11) + x * x + y * y)) / s
    cx += x / s
    cy += y / s
  }
  if (!finite(rad) || !(rad > 0)) {
    scoreDone(Infinity)
    return
  }
  go(P_SCORE)
}

function scoreRows(a: i32, b: i32): void {
  for (let i = a; i < b; i++) {
    const r = Math.hypot(f(ZZ, 2 * i) - cx, f(ZZ, 2 * i + 1) - cy)
    s0 += (r - rad) * (r - rad)
  }
}

// Advance the delay search, or start a complex solve.
function scoreDone(v: f64): void {
  score = v
  if (stage == 0) {
    if (v < gbest) {
      gbest = v
      gat = D
    }
    gk++
    if (gk < 33) {
      trial(seed - 0.5 + <f64>gk / 32)
      return
    }
    const g = 0.6180339887498949
    ga = gat - 1.0 / 32
    gb = gat + 1.0 / 32
    gx = gb - g * (gb - ga)
    gy = ga + g * (gb - ga)
    stage = 1
    half = 0
    trial(gx)
    return
  }
  if (stage == 1) {
    const g = 0.6180339887498949
    if (v < gbest) {
      gbest = v
      gat = D
    }
    if (half == 0) {
      gfx = v
      half = 1
      trial(gy)
      return
    }
    if (half == 1) gfy = v
    if (half == 2) gfx = v
    if (half == 3) gfy = v
    if (half == 1) gk = 0
    gk++
    if (gk > 24) {
      stage = 2
      start = 0
      haveBest = false
      trial(gat)
      return
    }
    if (gfx <= gfy) {
      gb = gy
      gy = gx
      gfy = gfx
      gx = gb - g * (gb - ga)
      half = 2
      trial(gx)
    } else {
      ga = gx
      gx = gy
      gfx = gfy
      gy = ga + g * (gb - ga)
      half = 3
      trial(gy)
    }
    return
  }
  if (!finite(v)) {
    nextStart()
    return
  }
  go(P_PEAK)
}

function peakRows(a: i32, b: i32): void {
  for (let i = a; i < b; i++) {
    const r = Math.hypot(f(ZZ, 2 * i) - 1, f(ZZ, 2 * i + 1))
    if (r > s0) {
      s0 = r
      at = i
    }
  }
}

@inline
function reach(i: i32): f64 {
  return Math.hypot(f(ZZ, 2 * i) - 1, f(ZZ, 2 * i + 1))
}

// Interpolated half-power abscissa in one direction or NaN.
function edgeAt(dir: i32): f64 {
  const lv = s0 / Math.SQRT2
  let i = at
  while (i + dir >= 0 && i + dir < N) {
    const a = reach(i)
    const b = reach(i + dir)
    if (b <= lv) {
      const x = f(XS, i)
      const t = a > b ? (a - lv) / (a - b) : 0
      return x + t * (f(XS, i + dir) - x)
    }
    i += dir
  }
  return NaN
}

function peakDone(): void {
  const l = edgeAt(-1)
  const r = edgeAt(1)
  if (!finite(l) || !finite(r) || !(r > l)) {
    nextStart()
    return
  }
  x0a = f(XS, at)
  b0a = Math.max(0.5 * (r - l), 1e-9)
  // Unwrapped phase about the circle center into SS.
  let last: f64 = 0
  let turns: f64 = 0
  for (let i = 0; i < N; i++) {
    const a = Math.atan2(f(ZZ, 2 * i + 1) - cy, f(ZZ, 2 * i) - cx)
    if (i > 0) {
      if (a - last > PI) turns -= 2 * PI
      if (a - last < -PI) turns += 2 * PI
    }
    last = a
    setF(SS, i, a + turns)
  }
  setF(PP, 0, f(SS, at))
  setF(PP, 1, x0a)
  setF(PP, 2, Math.log(b0a))
  memory.copy(PT, PP, 24)
  lam = 1e-3
  tries = 0
  first = true
  go(P_PHASE)
}

function phaseRows(a: i32, b: i32): void {
  const p0 = f(PT, 0)
  const x0 = f(PT, 1)
  const w = Math.exp(f(PT, 2))
  for (let i = a; i < b; i++) {
    const v = (f(XS, i) - x0) / w
    const q = 1 + v * v
    const r = f(SS, i) - (p0 - 2 * Math.atan(v))
    setF(RW, 0, 1)
    setF(RW, 1, 2 / (w * q))
    setF(RW, 2, 2 * v / q)
    setF(RW, 3, r)
    qrRow(RN, RW, 3)
    sseT += r * r
  }
}

// Solve the damped step from R into ST.  Returns scaled length.
function damped(n: i32): f64 {
  const w = n + 1
  memory.copy(R2, RC, <usize>(n * w) << 3)
  const k = Math.sqrt(lam)
  for (let j = 0; j < n; j++) {
    const d = column(RC, j, n)
    memory.fill(RW, 0, <usize>w << 3)
    setF(RW, j, k * d)
    qrRow(R2, RW, n)
  }
  if (!qrSolve(R2, n, ST)) return NaN
  let s: f64 = 0
  let t: f64 = 0
  for (let j = 0; j < n; j++) {
    const d = column(RC, j, n)
    s += d * f(ST, j) * d * f(ST, j)
    t += d * f(PP, j) * d * f(PP, j)
  }
  return Math.sqrt(s / (t + 1e-300))
}

function column(R: usize, j: i32, n: i32): f64 {
  let s: f64 = 0
  for (let i = 0; i <= j; i++) {
    const v = f(R, i * (n + 1) + j)
    s += v * v
  }
  return Math.max(Math.sqrt(s), 1e-12)
}

function phaseDone(): void {
  if (first || sseT < sse) {
    sse = sseT
    memory.copy(RC, RN, 96)
    memory.copy(PP, PT, 24)
    if (!first) lam /= 3
    first = false
  } else lam *= 10
  tries++
  const s = tries <= 12 ? damped(3) : 0
  if (tries > 12 || !(s > 1e-10)) {
    go(P_PICK)
    return
  }
  for (let j = 0; j < 3; j++) setF(PT, j, f(PP, j) + f(ST, j))
  go(P_PHASE)
}

// Complex residual of both starting points.
function pickRows(a: i32, b: i32): void {
  const c = 2 * (1 - cx)
  const d = -2 * cy
  const xp = f(PP, 1)
  const wp = Math.exp(f(PP, 2))
  for (let i = a; i < b; i++) {
    const zr = f(ZZ, 2 * i)
    const zi = f(ZZ, 2 * i + 1)
    for (let k = 0; k < 2; k++) {
      const v = k ? (f(XS, i) - xp) / wp : (f(XS, i) - x0a) / b0a
      const q = 1 + v * v
      // C/(1 + iv)
      const lr = (c + d * v) / q
      const li = (d - c * v) / q
      const e = zr - 1 + lr
      const g = zi + li
      if (k) s1 += e * e + g * g
      else s0 += e * e + g * g
    }
  }
}

function pickDone(): void {
  let x = x0a
  let w = b0a
  if (s1 < s0 && Math.abs(f(PP, 1)) < 1 && f(PP, 2) < 0) {
    x = f(PP, 1)
    w = Math.exp(f(PP, 2))
  }
  setF(PP, 0, x)
  setF(PP, 1, Math.log(w))
  setF(PP, 2, 2 * (1 - cx))
  setF(PP, 3, -2 * cy)
  setF(PP, 4, br)
  setF(PP, 5, bi)
  setF(PP, 6, D)
  setF(PP, 7, sl)
  beginSolve()
}

function beginSolve(): void {
  memory.copy(PT, PP, 64)
  lam = 1e-3
  tries = 0
  calm = 0
  first = true
  settled = false
  go(P_SOLVE)
}

// Rows of the full complex model at PT.  Writes the fit and the
// residual when last is set.
function modelRows(a: i32, b: i32, last: bool): void {
  const x0 = f(PT, 0)
  const w = Math.exp(f(PT, 1))
  const Cr = f(PT, 2)
  const Ci = f(PT, 3)
  const Br = f(PT, 4)
  const Bi = f(PT, 5)
  const d = f(PT, 6)
  const m = f(PT, 7)
  const o = outp(3)
  for (let i = a; i < b; i++) {
    const x = f(XS, i)
    const v = (x - x0) / w
    const q = 1 + v * v
    const Lr = 1 / q
    const Li = -v / q
    const Er = Math.cos(d * x)
    const Ei = -Math.sin(d * x)
    const t = 1 + m * x
    // BE, then H = t BE
    const er = Br * Er - Bi * Ei
    const ei = Br * Ei + Bi * Er
    const Hr = t * er
    const Hi = t * ei
    const ClR = Cr * Lr - Ci * Li
    const ClI = Cr * Li + Ci * Lr
    const Vr = 1 - ClR
    const Vi = -ClI
    const fr = Hr * Vr - Hi * Vi
    const fi = Hr * Vi + Hi * Vr
    const rr = yr(i) - fr
    const ri = yi(i) - fi
    // H L, then H C L^2
    const hr = Hr * Lr - Hi * Li
    const hi = Hr * Li + Hi * Lr
    const gr = hr * ClR - hi * ClI
    const gi = hr * ClI + hi * ClR
    const evr = t * (Er * Vr - Ei * Vi)
    const evi = t * (Er * Vi + Ei * Vr)
    let k: f64 = 1
    const a2 = rr * rr + ri * ri
    if (huber > 0 && a2 > huber * huber) {
      const r = Math.sqrt(a2)
      k = Math.sqrt(huber / r)
      sseT += 2 * huber * r - huber * huber
    } else sseT += a2
    // -i z = (zi, -zr)
    setF(RW, 0, k * gi / w)
    setF(RW, 1, k * gi * v)
    setF(RW, 2, -k * hr)
    setF(RW, 3, k * hi)
    setF(RW, 4, k * evr)
    setF(RW, 5, -k * evi)
    setF(RW, 6, k * x * fi)
    setF(RW, 7, k * x * (er * Vr - ei * Vi))
    setF(RW, 8, k * rr)
    qrRow(RN, RW, 8)
    setF(RW, 0, -k * gr / w)
    setF(RW, 1, -k * gr * v)
    setF(RW, 2, -k * hi)
    setF(RW, 3, -k * hr)
    setF(RW, 4, k * evi)
    setF(RW, 5, k * evr)
    setF(RW, 6, -k * x * fr)
    setF(RW, 7, k * x * (er * Vi + ei * Vr))
    setF(RW, 8, k * ri)
    qrRow(RN, RW, 8)
    if (last) {
      setF(o, 2 * i, fr)
      setF(o, 2 * i + 1, fi)
      setF(WW, 2 * i, rr)
      setF(WW, 2 * i + 1, ri)
      s0 += a2
      if (i > 0) {
        const pr = f(WW, 2 * i - 2)
        const pi = f(WW, 2 * i - 1)
        s1 += rr * pr + ri * pi
        s2 += ri * pr - rr * pi
      }
      s3 = Math.max(s3, Math.max(Math.abs(rr), Math.abs(ri)))
    }
  }
}

function legal(p: usize): bool {
  for (let j = 0; j < 8; j++) if (!finite(f(p, j))) return false
  if (!(Math.abs(f(p, 0)) < 1)) return false
  if (!(f(p, 1) < 0 && f(p, 1) > -30)) return false
  if (!(Math.abs(f(p, 7)) <= 0.2)) return false
  return f(p, 6) >= useLo && f(p, 6) <= useHi
}

function solveDone(): void {
  if (first || sseT < sse) {
    const gain = first ? 1 : (sse - sseT) / sse
    if (!first) lam /= 3
    calm = !first && gain < 1e-12 ? calm + 1 : 0
    sse = sseT
    memory.copy(RC, RN, 576)
    memory.copy(PP, PT, 64)
    first = false
  } else lam *= 10
  if (calm >= 2 || sse == 0) settled = true
  while (!settled && tries < 60) {
    tries++
    const s = damped(8)
    if (!(s > 1e-10)) {
      settled = true
      break
    }
    for (let j = 0; j < 8; j++) setF(PT, j, f(PP, j) + f(ST, j))
    if (legal(PT)) {
      go(P_SOLVE)
      return
    }
    lam *= 10
  }
  if (reweighted) {
    memory.copy(PT, PP, 64)
    go(P_FINAL)
    return
  }
  if (start == 0) {
    sse0 = sse
    delay0 = f(PP, 6)
  } else if (haveBest) {
    const a = Math.abs(f(PP, 6) - delay0)
    const c = Math.abs(sse - sse0) <= 0.01 * Math.max(sse, sse0)
    if (a > 0.01 * Math.max(1, Math.abs(delay0)) && c) {
      gates |= 2048
    }
  }
  if (!haveBest || sse < bestSse) {
    bestSse = sse
    memory.copy(BP, PP, 64)
    haveBest = true
  }
  nextStart()
}

function nextStart(): void {
  start++
  if (start == 1) {
    stage = 2
    trial(seed)
    return
  }
  if (!haveBest) {
    phase = 0
    return
  }
  memory.copy(PT, BP, 64)
  memory.copy(PP, BP, 64)
  go(P_FINAL)
}

function gate(bit: i32, bad: bool): void {
  if (bad) gates |= 1 << bit
}

function finish(): i32 {
  const x0 = f(PP, 0)
  const b = Math.exp(f(PP, 1))
  const Cr = f(PP, 2)
  const Ci = f(PP, 3)
  const mag = Math.hypot(f(PP, 4), f(PP, 5))
  const rms = Math.sqrt(s0 / N)
  // Robust scale of single quadratures about zero.
  for (let i = 0; i < 2 * N; i++) {
    setF(SS, i, Math.abs(f(WW, i)))
  }
  sortF(SS, 2 * N)
  const sd = 1.4826 * medianSorted(SS, 2 * N)
  if (robust && !reweighted) {
    reweighted = true
    huber = Math.max(2.5 * sd, 1e-12 * mag)
    beginSolve()
    return MORE
  }
  const quiet = rms <= 1e-9 * mag
  const corr = quiet ? 0 : Math.hypot(s1, s2) / s0
  gate(9, s3 > Math.max(8 * sd, 1e-9 * mag))
  let inside = 0
  let gap: f64 = 0
  for (let i = 0; i < N; i++) {
    const a = Math.abs(f(XS, i) - x0)
    if (a < b) inside++
    if (i > 0 && a < 4 * b) {
      gap = Math.max(gap, f(XS, i) - f(XS, i - 1))
    }
  }
  gate(0, inside < 10)
  gate(1, 1 - Math.abs(x0) < 8 * b)
  gate(2, gap > 0.5 * b)
  const turn = 2 * (Math.atan((1 - x0) / b) +
    Math.atan((1 + x0) / b))
  gate(3, !(turn > 1.5 * PI))
  gate(4, !(Math.hypot(Cr, Ci) * mag > 20 * rms))
  gate(5, !(Cr > 0 && Cr < 2))
  const theta = Math.atan2(Ci, Cr)
  gate(6, Math.abs(theta) > 0.2)
  gate(7, rms > 0.005 * mag)
  gate(8, corr >= 0.25)
  // Covariance through the undamped triangular factor.
  let lo = Infinity
  let hi: f64 = 0
  for (let j = 0; j < 8; j++) {
    const d = Math.abs(f(RN, 9 * j + j)) / column(RN, j, 8)
    lo = Math.min(lo, d)
    hi = Math.max(hi, d)
  }
  const ranked = lo > 1e-10 * hi
  gate(10, !ranked)
  const s2v = s0 / <f64>(2 * N - 8)
  const cf = outp(1)
  memory.fill(cf, 0, 512)
  memory.fill(outp(2), 0, 288)
  if (ranked) {
    memory.fill(RI, 0, 512)
    for (let k = 0; k < 8; k++) {
      for (let i = k; i >= 0; i--) {
        let s: f64 = i == k ? 1 : 0
        for (let j = i + 1; j <= k; j++) {
          s -= f(RN, 9 * i + j) * f(RI, 8 * j + k)
        }
        setF(RI, 8 * i + k, s / f(RN, 9 * i + i))
      }
    }
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        let s: f64 = 0
        for (let k = max(i, j); k < 8; k++) {
          s += f(RI, 8 * i + k) * f(RI, 8 * j + k)
        }
        setF(cf, 8 * i + j, s2v * s)
      }
    }
  }
  const f0 = FM + FH * x0
  const Ql = f0 / (2 * FH * b)
  const kap = 4 * PI * FH * b
  const hasEx = Cr > 0
  const hasIn = Cr < 2
  const part = 1 - 0.5 * Cr
  const Qex = hasEx ? 2 * Ql / Cr : 0
  const Qi = hasIn ? Ql / part : 0
  memory.fill(JO, 0, 384)
  const dq = 1 / (2 * b)
  setF(JO, 0, FH)
  setF(JO, 8, dq)
  setF(JO, 9, -Ql)
  if (hasEx) {
    setF(JO, 16, 2 * dq / Cr)
    setF(JO, 17, -Qex)
    setF(JO, 18, -Qex / Cr)
  }
  if (hasIn) {
    setF(JO, 24, dq / part)
    setF(JO, 25, -Qi)
    setF(JO, 26, 0.5 * Qi / part)
  }
  setF(JO, 33, 0.5 * kap * Cr)
  setF(JO, 34, 0.5 * kap)
  setF(JO, 41, kap * part)
  setF(JO, 42, -0.5 * kap)
  const co = outp(2)
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      let s: f64 = 0
      for (let p = 0; p < 3; p++) {
        for (let q = 0; q < 3; q++) {
          s += f(JO, 8 * i + p) * f(cf, 8 * p + q) *
            f(JO, 8 * j + q)
        }
      }
      setF(co, 6 * i + j, s)
    }
  }
  const o = outp(0)
  setF(o, 0, f0)
  setF(o, 1, Ql)
  setF(o, 2, Qex)
  setF(o, 3, Qi)
  setF(o, 4, hasEx ? 0.5 * kap * Cr : 0)
  setF(o, 5, hasIn ? kap * part : 0)
  setF(o, 6, f(PP, 6) / (2 * PI * FH))
  setF(o, 7, theta)
  setF(o, 8, f(PP, 4))
  setF(o, 9, f(PP, 5))
  setF(o, 10, f(PP, 7))
  setF(o, 11, Cr)
  setF(o, 12, Ci)
  setF(o, 13, rms)
  setF(o, 14, corr)
  let valid: u32 = 0x7fff
  if (!hasEx) valid &= ~(4 | 16)
  if (!hasIn) valid &= ~(8 | 32)
  setU(outp(4), 0, valid)
  const sc = Math.sqrt(f(cf, 18))
  if (2 - Cr <= 3 * sc) warn(W_WEAK)
  if (gates) warn(W_FIT)
  detail(gates)
  publish(0, 1)
  publish(1, 1)
  publish(2, 1)
  publish(3, N)
  publish(4, 1)
  return settled ? OK : fail(NOCONV, gates)
}

function begin(): i32 {
  N = inCount(0)
  const c = inp(2)
  if (u(c, 0) > 1) return fail(DOMAIN, 200000)
  if (u(c, 1) > 1) return fail(DOMAIN, 200001)
  if (outCap(3) < N) return fail(CAPACITY, 3)
  prior = u(c, 0) == 1
  robust = u(c, 1) == 1
  reweighted = false
  huber = 0
  if (prior && !(f(inp(1), 0) <= f(inp(1), 1))) {
    return fail(DOMAIN, 3 * N + 1)
  }
  const a = f(inp(0), 0)
  const b = f(inp(0), 3 * (N - 1))
  if (!(b > a)) return fail(DOMAIN, 3 * N - 2)
  FM = 0.5 * (a + b)
  FH = 0.5 * (b - a)
  peak = 0
  gates = 0
  go(P_PREP)
  return OK
}

export function opCircle(): i32 {
  if (!resuming) {
    const s = begin()
    if (s != OK) return s
  }
  let left = 2048
  while (left > 0) {
    const a = cur
    const b = min(N, a + left)
    left -= b - a
    cur = b
    if (phase == P_PREP) {
      const s = prepRows(a, b)
      if (s != OK) return s
    } else if (phase == P_EDGE) edgeRows(a, b)
    else if (phase == P_CAL) calRows(a, b)
    else if (phase == P_MOM) momRows(a, b)
    else if (phase == P_SCORE) scoreRows(a, b)
    else if (phase == P_PEAK) peakRows(a, b)
    else if (phase == P_PHASE) phaseRows(a, b)
    else if (phase == P_PICK) pickRows(a, b)
    else if (phase == P_SOLVE) modelRows(a, b, false)
    else modelRows(a, b, true)
    if (b < N) return MORE
    if (phase == P_PREP) {
      const s = prepDone()
      if (s != OK) return s
    } else if (phase == P_EDGE) edgeDone()
    else if (phase == P_CAL) calDone()
    else if (phase == P_MOM) momDone()
    else if (phase == P_SCORE) scoreDone(s0 / N / (rad * rad))
    else if (phase == P_PEAK) peakDone()
    else if (phase == P_PHASE) phaseDone()
    else if (phase == P_PICK) pickDone()
    else if (phase == P_SOLVE) solveDone()
    else {
      const s = finish()
      if (s != MORE) return s
    }
    // No start survived, so the band holds no measurable circle.
    if (phase == 0) return fail(NOINFO, 4)
  }
  return MORE
}
