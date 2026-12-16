// Ops 2 and 3.  Two-harmonic current-phase relation, local field
// trial and straight-strip leads.  SD p. 2, FR p. 1, Monaco p. 3.
import {
  inp, inCount, outp, publish, f, setF, u, setU, fail, warn,
  DOMAIN, NOCONV, UNSTABLE, SINGULAR, OK, W_EXTRAP, W_APPROX,
  W_BRANCH
} from './abi'
import { PI, PHIB, PHI0, MU0, sinc } from './math'
import { polyRoots } from './roots'

const PC: usize = memory.data(5 * 8, 8)
const PR: usize = memory.data(16 * 8, 8)
const ST: usize = memory.data(34 * 8, 8)

let a1: f64 = 0
let a2: f64 = 0
let dl: f64 = 0

@inline
function cur(x: f64): f64 {
  return a1 * Math.sin(x) + a2 * Math.sin(2 * x + dl)
}

@inline
function slope(x: f64): f64 {
  return a1 * Math.cos(x) + 2 * a2 * Math.cos(2 * x + dl)
}

@inline
function energy(x: f64): f64 {
  return -a1 * Math.cos(x) - 0.5 * a2 * Math.cos(2 * x + dl)
}

// Stationary phases on one tangent half-angle chart.
function chart(s: f64, off: f64, k0: i32): i32 {
  const c = 2 * a2 * Math.cos(dl)
  const d = 8 * a2 * Math.sin(dl)
  setF(PC, 0, s * a1 + c)
  setF(PC, 1, -d)
  setF(PC, 2, -6 * c)
  setF(PC, 3, d)
  setF(PC, 4, -s * a1 + c)
  const m = polyRoots(PC, 4, -1, 1, PR)
  let k = k0
  for (let i = 0; i < m; i++) {
    let x = 2 * Math.atan(f(PR, i)) + off
    if (x >= PI) x -= 2 * PI
    let dup = false
    for (let j = 0; j < k; j++) {
      const g = Math.abs(x - f(ST, j))
      if (g < 1e-10 || 2 * PI - g < 1e-10) dup = true
    }
    if (!dup && k < 16) setF(ST, k++, x)
  }
  return k
}

function sortSmall(p: usize, m: i32): void {
  for (let i = 1; i < m; i++) {
    const v = f(p, i)
    let j = i - 1
    while (j >= 0 && f(p, j) > v) {
      setF(p, j + 1, f(p, j))
      j--
    }
    setF(p, j + 1, v)
  }
}

// Solve I(x) = ib on a rising interval.
function rise(a: f64, b: f64, ib: f64): f64 {
  let lo = a
  let hi = b
  for (let i = 0; i < 80; i++) {
    const m = 0.5 * (lo + hi)
    const y = cur(m) - ib
    if (y == 0) return m
    if (y < 0) lo = m
    else hi = m
    if (hi - lo <= 1e-13) break
  }
  return 0.5 * (lo + hi)
}

@inline
function wrap(x: f64): f64 {
  return x - 2 * PI * Math.floor((x + PI) / (2 * PI))
}

export function opCpr(): i32 {
  const p = inp(0)
  const q = inp(1)
  for (let i = 0; i < 4; i++) {
    if (u(q, i) > 1) return fail(DOMAIN, 12 + i)
  }
  const field = u(q, 0) == 1
  const hasPrev = u(q, 1) == 1
  const hasSelf = u(q, 2) == 1
  const hasFilm = u(q, 3) == 1
  const CJ = f(p, 4)
  const area = f(p, 7)
  const self = f(p, 8)
  const lam = f(p, 9)
  const film = f(p, 10)
  if (!(CJ >= 0)) return fail(DOMAIN, 5)
  if (hasSelf && !(area > 0)) return fail(DOMAIN, 8)
  if (hasSelf && !(self > 0)) return fail(DOMAIN, 9)
  if (hasFilm && !(lam > 0)) return fail(DOMAIN, 10)
  if (hasFilm && !(film > 0)) return fail(DOMAIN, 11)
  const s0 = Math.abs(f(p, 0)) + 2 * Math.abs(f(p, 1))
  if (!(s0 > 0)) return fail(SINGULAR, 1)
  dl = f(p, 2)
  let m1 = f(p, 0)
  let m2 = f(p, 1)
  // Zero-field critical current sets Jc for the self-field length.
  let j0: f64 = 0
  if (hasSelf) {
    a1 = m1 / s0
    a2 = m2 / s0
    const k = chart(-1, PI, chart(1, 0, 0))
    for (let i = 0; i < k; i++) {
      j0 = Math.max(j0, Math.abs(cur(f(ST, i))))
    }
    j0 *= s0
  }
  if (field) {
    const x = PI * f(p, 6) / PHI0
    m1 *= sinc(x)
    m2 *= sinc(2 * x)
  }
  const sc = Math.abs(m1) + 2 * Math.abs(m2)
  if (!(sc > 1e-12 * s0)) return fail(SINGULAR, 7)
  a1 = m1 / sc
  a2 = m2 / sc
  const ib = f(p, 3) / sc
  const k = chart(-1, PI, chart(1, 0, 0))
  if (k < 2) return fail(NOCONV, 0)
  sortSmall(ST, k)
  setF(ST, k, f(ST, 0) + 2 * PI)
  let hi = -Infinity
  let lo = Infinity
  for (let i = 0; i < k; i++) {
    const y = cur(f(ST, i))
    hi = Math.max(hi, y)
    lo = Math.min(lo, y)
  }
  let branch = -1
  let best = Infinity
  let bestAbs = Infinity
  let x0: f64 = 0
  for (let i = 0; i < k; i++) {
    const a = f(ST, i)
    const b = f(ST, i + 1)
    const ya = cur(a)
    const yb = cur(b)
    if (!(yb > ya)) continue
    if (hasPrev) {
      const mid = 0.5 * (a + b)
      const dist = Math.max(0,
        Math.abs(wrap(f(p, 5) - mid)) - 0.5 * (b - a))
      if (dist < best) {
        best = dist
        branch = i
      }
      continue
    }
    if (!(ya < 0 && yb > 0)) continue
    const r = wrap(rise(a, b, 0))
    const e = energy(r)
    const ar = Math.abs(r)
    const tie = Math.abs(e - best) <= 1e-12
    const closer = ar < bestAbs - 1e-10 ||
      (Math.abs(ar - bestAbs) <= 1e-10 && r < x0)
    if (branch < 0 || e < best - 1e-12 || (tie && closer)) {
      best = e
      bestAbs = ar
      branch = i
      x0 = r
    }
  }
  if (branch < 0) return fail(UNSTABLE, 4)
  if (hasPrev && best > 0) warn(W_BRANCH)
  const a = f(ST, branch)
  const b = f(ST, branch + 1)
  if (!(cur(a) < ib && ib < cur(b))) return fail(UNSTABLE, 4)
  let phi = rise(a, b, ib)
  if (hasPrev) {
    const turns = Math.round((f(p, 5) - phi) / (2 * PI))
    phi += 2 * PI * turns
  } else phi = wrap(phi)
  const d1 = slope(phi)
  if (!(d1 >= 1e-8)) return fail(UNSTABLE, 2)
  const D1 = d1 * sc
  const LJ = PHIB / D1
  const o = outp(0)
  setF(o, 0, phi)
  setF(o, 1, D1)
  const t2 = 2 * phi + dl
  setF(o, 2, -m1 * Math.sin(phi) - 4 * m2 * Math.sin(t2))
  setF(o, 3, -m1 * Math.cos(phi) - 8 * m2 * Math.cos(t2))
  setF(o, 4, LJ)
  setF(o, 5, hi * sc)
  setF(o, 6, lo * sc)
  setF(o, 7, CJ > 0 ? 1 / Math.sqrt(LJ * CJ) : 0)
  setF(o, 8, hasFilm ? 2 * lam * lam / film : 0)
  setF(o, 9, hasSelf
    ? Math.sqrt(PHIB / (MU0 * self * (j0 / area))) : 0)
  if (hasFilm && film > 0.1 * lam) warn(W_EXTRAP)
  if (field) warn(W_APPROX)
  const w = outp(1)
  setU(w, 0, CJ > 0 ? 1 : 0)
  setU(w, 1, hasFilm ? 1 : 0)
  setU(w, 2, hasSelf ? 1 : 0)
  publish(0, 1)
  publish(1, 1)
  return OK
}

export function opLeads(): i32 {
  const rows = inp(0)
  const p = inp(1)
  const m = inCount(0)
  let lg: f64 = 0
  let lk: f64 = 0
  for (let i = 0; i < m; i++) {
    const d = f(rows, 4 * i)
    const w = f(rows, 4 * i + 1)
    const t = f(rows, 4 * i + 2)
    const s = f(rows, 4 * i + 3)
    if (!(d > 0)) return fail(DOMAIN, 4 * i + 1)
    if (!(w > 0)) return fail(DOMAIN, 4 * i + 2)
    if (!(t > 0)) return fail(DOMAIN, 4 * i + 3)
    if (!(s >= 0)) return fail(DOMAIN, 4 * i + 4)
    const q = (w + t) / d
    if (q > 0.2) warn(W_EXTRAP)
    lg += MU0 * d / (2 * PI) *
      (Math.log(2 / q) + 0.5 + 0.2235 * q)
    lk += s * d / w
  }
  const total = lg + lk + f(p, 0) + 2 * f(p, 1)
  if (!(total > 0)) return fail(DOMAIN, 4 * m + 1)
  const o = outp(0)
  setF(o, 0, lg)
  setF(o, 1, lk)
  setF(o, 2, total)
  publish(0, 1)
  return OK
}
