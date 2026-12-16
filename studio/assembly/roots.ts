// Real roots of a polynomial of degree 8 or less on an interval.
// Split at the roots of each derivative, then bisect.
import { f, setF } from './abi'

// Workspace: nine derivative rows of nine coefficients, then two
// root lists of sixteen.
const W: usize = memory.data(9 * 9 * 8 + 32 * 8, 8)
const LA: usize = W + 648
const LB: usize = W + 776

function evalP(c: usize, deg: i32, x: f64): f64 {
  let s = f(c, deg)
  for (let i = deg - 1; i >= 0; i--) s = s * x + f(c, i)
  return s
}

function sizeP(c: usize, deg: i32, x: f64): f64 {
  const a = Math.abs(x)
  let s = Math.abs(f(c, deg))
  for (let i = deg - 1; i >= 0; i--) {
    s = s * a + Math.abs(f(c, i))
  }
  return s
}

function bisect(c: usize, deg: i32, a: f64, b: f64): f64 {
  let lo = a
  let hi = b
  const neg = evalP(c, deg, lo) < 0
  for (let i = 0; i < 96; i++) {
    const m = 0.5 * (lo + hi)
    if (m == lo || m == hi) break
    const y = evalP(c, deg, m)
    if (y == 0) return m
    if (y < 0 == neg) lo = m
    else hi = m
    if (hi - lo <= 1e-15 * Math.max(1, Math.abs(m))) break
  }
  return 0.5 * (lo + hi)
}

// Coefficients ascending at c.  Roots ascending at out, at most
// 2 deg of them.  Near-zero turning points count as roots.
export function polyRoots(
  c: usize, degree: i32, lo: f64, hi: f64, out: usize
): i32 {
  let deg = degree
  while (deg > 0 && f(c, deg) == 0) deg--
  if (deg == 0) return 0
  for (let i = 0; i <= deg; i++) setF(W, i, f(c, i))
  for (let d = 1; d < deg; d++) {
    const p = W + <usize>(d - 1) * 72
    const q = W + <usize>d * 72
    for (let i = 0; i <= deg - d; i++) {
      setF(q, i, f(p, i + 1) * <f64>(i + 1))
    }
  }
  let prev = LA
  let next = LB
  let np = 0
  for (let d = deg - 1; d >= 0; d--) {
    const p = W + <usize>d * 72
    const m = deg - d
    let k = 0
    let a = lo
    for (let i = 0; i <= np; i++) {
      const b = i < np ? f(prev, i) : hi
      const ya = evalP(p, m, a)
      const yb = evalP(p, m, b)
      const za = Math.abs(ya) <= 4e-16 * sizeP(p, m, a)
      const zb = Math.abs(yb) <= 4e-16 * sizeP(p, m, b)
      if (za) k = push(next, k, a)
      if (!za && !zb && ya < 0 != yb < 0) {
        k = push(next, k, bisect(p, m, a, b))
      }
      if (zb) k = push(next, k, b)
      a = b
    }
    const t = prev
    prev = next
    next = t
    np = k
  }
  for (let i = 0; i < np; i++) setF(out, i, f(prev, i))
  return np
}

function push(list: usize, k: i32, x: f64): i32 {
  if (k > 0 && x <= f(list, k - 1)) return k
  if (k == 16) return k
  setF(list, k, x)
  return k + 1
}
