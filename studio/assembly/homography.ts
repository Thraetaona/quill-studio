// Op 9.  Normalized four-point projective map from photo pixels
// to chip nm, its inverse, and propagated click uncertainty.
import {
  SCRATCH, inp, inCount, outp, outCap, publish, f, setF, fail,
  finite, DOMAIN, SINGULAR, CAPACITY, OK
} from './abi'
import { solveDense } from './qr'

const A: usize = SCRATCH
const M4: usize = SCRATCH + 4096
const HK: usize = SCRATCH + 8192
const INV: usize = SCRATCH + 12288

// Residue registers of the last projection.
let X: f64 = 0
let Y: f64 = 0
let W: f64 = 0

function project(h: usize, x: f64, y: f64): bool {
  const a = f(h, 6) * x
  const b = f(h, 7) * y
  const c = f(h, 8)
  W = a + b + c
  const s = Math.abs(a) + Math.abs(b) + Math.abs(c)
  if (Math.abs(W) < 1e-10 * s) return false
  X = (f(h, 0) * x + f(h, 1) * y + f(h, 2)) / W
  Y = (f(h, 3) * x + f(h, 4) * y + f(h, 5)) / W
  return finite(X) && finite(Y)
}

// Normalized solve of the map taking the first pair to the second.
// Returns the pivot ratio.  cond receives the infinity norm value.
let COND: f64 = 0

function fit(q: usize, h: usize, needCond: bool): f64 {
  let cu: f64 = 0
  let cv: f64 = 0
  let cx: f64 = 0
  let cy: f64 = 0
  for (let i = 0; i < 4; i++) {
    cu += 0.25 * f(q, 4 * i)
    cv += 0.25 * f(q, 4 * i + 1)
    cx += 0.25 * f(q, 4 * i + 2)
    cy += 0.25 * f(q, 4 * i + 3)
  }
  let a: f64 = 0
  let b: f64 = 0
  for (let i = 0; i < 4; i++) {
    const p = f(q, 4 * i) - cu
    const r = f(q, 4 * i + 1) - cv
    const s = f(q, 4 * i + 2) - cx
    const t = f(q, 4 * i + 3) - cy
    a += 0.25 * (p * p + r * r)
    b += 0.25 * (s * s + t * t)
  }
  if (!(a > 0) || !(b > 0)) return 0
  const si = Math.sqrt(2 / a)
  const sc = Math.sqrt(2 / b)
  const cols = needCond ? 17 : 9
  memory.fill(A, 0, 8 * 17 * 8)
  for (let i = 0; i < 4; i++) {
    const u = si * (f(q, 4 * i) - cu)
    const v = si * (f(q, 4 * i + 1) - cv)
    const x = sc * (f(q, 4 * i + 2) - cx)
    const y = sc * (f(q, 4 * i + 3) - cy)
    const r = 2 * i * cols
    const s = r + cols
    setF(A, r, u)
    setF(A, r + 1, v)
    setF(A, r + 2, 1)
    setF(A, r + 6, -(u * x))
    setF(A, r + 7, -(v * x))
    setF(A, r + 8, x)
    setF(A, s + 3, u)
    setF(A, s + 4, v)
    setF(A, s + 5, 1)
    setF(A, s + 6, -(u * y))
    setF(A, s + 7, -(v * y))
    setF(A, s + 8, y)
  }
  let nA: f64 = 0
  if (needCond) {
    for (let i = 0; i < 8; i++) {
      let s: f64 = 0
      for (let j = 0; j < 8; j++) {
        s += Math.abs(f(A, i * cols + j))
      }
      nA = Math.max(nA, s)
      setF(A, i * cols + 9 + i, 1)
    }
  }
  const ratio = solveDense(A, 8, cols - 8)
  if (ratio < 1e-12) return 0
  if (needCond) {
    let nI: f64 = 0
    for (let i = 0; i < 8; i++) {
      let s: f64 = 0
      for (let j = 0; j < 8; j++) {
        s += Math.abs(f(A, i * cols + 9 + j))
      }
      nI = Math.max(nI, s)
    }
    COND = nA * nI
  }
  // H = inv(Tchip) Hn Timg, Timg = si [I, -c], likewise Tchip.
  const n0 = f(A, 8)
  const n1 = f(A, cols + 8)
  const n2 = f(A, 2 * cols + 8)
  const n3 = f(A, 3 * cols + 8)
  const n4 = f(A, 4 * cols + 8)
  const n5 = f(A, 5 * cols + 8)
  const n6 = f(A, 6 * cols + 8)
  const n7 = f(A, 7 * cols + 8)
  const g6 = n6 * si
  const g7 = n7 * si
  const g8 = 1 - si * (n6 * cu + n7 * cv)
  const t2 = n2 - si * (n0 * cu + n1 * cv)
  const t5 = n5 - si * (n3 * cu + n4 * cv)
  setF(h, 0, n0 * si / sc + cx * g6)
  setF(h, 1, n1 * si / sc + cx * g7)
  setF(h, 2, t2 / sc + cx * g8)
  setF(h, 3, n3 * si / sc + cy * g6)
  setF(h, 4, n4 * si / sc + cy * g7)
  setF(h, 5, t5 / sc + cy * g8)
  setF(h, 6, g6)
  setF(h, 7, g7)
  setF(h, 8, g8)
  return ratio
}

// Adjugate inverse scaled so the last entry is one.
function invert(h: usize, g: usize): bool {
  const a = f(h, 0)
  const b = f(h, 1)
  const c = f(h, 2)
  const d = f(h, 3)
  const e = f(h, 4)
  const k = f(h, 5)
  const p = f(h, 6)
  const q = f(h, 7)
  const r = f(h, 8)
  const s = a * e - b * d
  if (s == 0 || !finite(s)) return false
  setF(g, 0, (e * r - k * q) / s)
  setF(g, 1, (c * q - b * r) / s)
  setF(g, 2, (b * k - c * e) / s)
  setF(g, 3, (k * p - d * r) / s)
  setF(g, 4, (a * r - c * p) / s)
  setF(g, 5, (c * d - a * k) / s)
  setF(g, 6, (d * q - e * p) / s)
  setF(g, 7, (b * p - a * q) / s)
  setF(g, 8, 1)
  return true
}

// Signed turn of three consecutive corners, columns a and a + 1.
function turn(q: usize, i: i32, a: i32): f64 {
  const p0 = 4 * (i & 3) + a
  const p1 = 4 * ((i + 1) & 3) + a
  const p2 = 4 * ((i + 2) & 3) + a
  const ux = f(q, p1) - f(q, p0)
  const uy = f(q, p1 + 1) - f(q, p0 + 1)
  const vx = f(q, p2) - f(q, p1)
  const vy = f(q, p2 + 1) - f(q, p1 + 1)
  return ux * vy - uy * vx
}

// Convex order, 30 px sides, 15 px altitudes and one sign flip.
function checkCorners(q: usize): i32 {
  const s = turn(q, 0, 0) > 0
  const t = turn(q, 0, 2) > 0
  for (let i = 0; i < 4; i++) {
    const a = turn(q, i, 0)
    const b = turn(q, i, 2)
    if (a == 0 || a > 0 != s) return 100 + i
    if (b == 0 || b > 0 != t) return 104 + i
    const j = 4 * i
    const k = 4 * ((i + 1) & 3)
    const m = 4 * ((i + 2) & 3)
    const side = Math.hypot(f(q, k) - f(q, j),
      f(q, k + 1) - f(q, j + 1))
    if (side < 30) return 108 + i
    const diag = Math.hypot(f(q, m) - f(q, j),
      f(q, m + 1) - f(q, j + 1))
    if (Math.abs(a) < 15 * Math.max(side, diag)) return 112 + i
  }
  return s == t ? 116 : 0
}

// Four marks, then the window 1.25 times larger, then a grid.
function roundTrip(q: usize, h: usize, g: usize): i32 {
  let sign: f64 = 0
  let cx: f64 = 0
  let cy: f64 = 0
  for (let i = 0; i < 4; i++) {
    cx += 0.25 * f(q, 4 * i + 2)
    cy += 0.25 * f(q, 4 * i + 3)
  }
  for (let a = 0; a < 9; a++) {
    for (let b = 0; b < 9; b++) {
      const s = <f64>a / 8
      const t = <f64>b / 8
      // Bilinear point of the chip quadrilateral, widened.
      const w0 = (1 - s) * (1 - t)
      const w1 = s * (1 - t)
      const w2 = s * t
      const w3 = (1 - s) * t
      const x = cx + 1.25 * (w0 * f(q, 2) + w1 * f(q, 6) +
        w2 * f(q, 10) + w3 * f(q, 14) - cx)
      const y = cy + 1.25 * (w0 * f(q, 3) + w1 * f(q, 7) +
        w2 * f(q, 11) + w3 * f(q, 15) - cy)
      if (!project(g, x, y)) return 1
      const u = X
      const v = Y
      if (sign == 0) sign = W > 0 ? 1 : -1
      else if (W * sign <= 0) return 1
      if (!project(h, u, v)) return 2
      if (!project(g, X, Y)) return 2
      if (Math.hypot(X - u, Y - v) >= 1e-4) return 3
    }
  }
  for (let i = 0; i < 4; i++) {
    if (!project(h, f(q, 4 * i), f(q, 4 * i + 1))) return 2
    if (!project(g, X, Y)) return 2
    const e = Math.hypot(X - f(q, 4 * i), Y - f(q, 4 * i + 1))
    if (e >= 1e-4) return 3
  }
  return 0
}

export function opRegister(): i32 {
  const q = inp(0)
  const pts = inp(1)
  const m = inCount(1)
  const sigma = f(inp(2), 0)
  const place = f(inp(2), 1)
  if (!(sigma >= 0)) return fail(DOMAIN, 90)
  if (!(place >= 0)) return fail(DOMAIN, 91)
  if (outCap(2) < m) return fail(CAPACITY, 2)
  const bad = checkCorners(q)
  if (bad) return fail(DOMAIN, bad)
  const h = outp(0)
  const g = outp(1)
  if (fit(q, HK, true) == 0) return fail(SINGULAR, 0)
  if (!(COND <= 1e9)) return fail(SINGULAR, 1)
  const cond = COND
  if (!invert(HK, INV)) return fail(SINGULAR, 2)
  const rt = roundTrip(q, HK, INV)
  if (rt) return fail(SINGULAR, 2 + rt)
  for (let i = 0; i < m; i++) {
    if (!project(HK, f(pts, 2 * i), f(pts, 2 * i + 1))) {
      return fail(SINGULAR, 10 + i)
    }
  }
  // Sixteen refits for the sensitivity to each clicked mark.
  for (let k = 0; k < 8; k++) {
    for (let s = 0; s < 2; s++) {
      memory.copy(M4, q, 128)
      const at = 4 * (k >> 1) + (k & 1)
      setF(M4, at, f(q, at) + (s ? 0.25 : -0.25))
      const to = HK + <usize>(1 + 2 * k + s) * 72
      if (fit(M4, to, false) == 0) return fail(SINGULAR, 6)
    }
  }
  memory.copy(h, HK, 72)
  memory.copy(g, INV, 72)
  const o = outp(2)
  for (let i = 0; i < m; i++) {
    const pu = f(pts, 2 * i)
    const pv = f(pts, 2 * i + 1)
    project(HK, pu, pv)
    const x = X
    const y = Y
    const w = W
    const a = (f(HK, 0) - x * f(HK, 6)) / w
    const b = (f(HK, 1) - x * f(HK, 7)) / w
    const c = (f(HK, 3) - y * f(HK, 6)) / w
    const d = (f(HK, 4) - y * f(HK, 7)) / w
    let xx = a * a + b * b
    let xy = a * c + b * d
    let yy = c * c + d * d
    for (let k = 0; k < 8; k++) {
      const lo = HK + <usize>(1 + 2 * k) * 72
      if (!project(lo, pu, pv)) return fail(SINGULAR, 10 + i)
      const x0 = X
      const y0 = Y
      if (!project(lo + 72, pu, pv)) {
        return fail(SINGULAR, 10 + i)
      }
      const dx = (X - x0) / 0.5
      const dy = (Y - y0) / 0.5
      xx += dx * dx
      xy += dx * dy
      yy += dy * dy
    }
    const t = 0.5 * (xx + yy)
    const r = Math.hypot(0.5 * (xx - yy), xy)
    setF(o, 3 * i, x)
    setF(o, 3 * i + 1, y)
    // Three times this is 3 sigma plus the placement budget.
    setF(o, 3 * i + 2, sigma * Math.sqrt(t + r) + place / 3)
  }
  setF(outp(3), 0, cond)
  publish(0, 1)
  publish(1, 1)
  publish(2, m)
  publish(3, 1)
  return OK
}
