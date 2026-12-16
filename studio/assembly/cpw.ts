// Op 1.  Finite-substrate conformal map plus kinetic sheet terms.
// SI pp. 34, 39-40, GO p. 3, GA p. 70 Eq. (3.49).
import {
  inp, outp, publish, f, setF, fail, warn, finite, DOMAIN, NOCONV,
  OK, W_EXTRAP
} from './abi'
import {
  PI, MU0, EPS0, ellipK, ellipRatio, logSinh
} from './math'

export function opCpw(): i32 {
  const p = inp(0)
  const W = f(p, 0)
  const S = f(p, 1)
  const Hs = f(p, 2)
  const t = f(p, 3)
  const er = f(p, 4)
  const lc = f(p, 5)
  const lg = f(p, 6)
  const over = f(p, 7)
  if (!(W > 0)) return fail(DOMAIN, 1)
  if (!(S > 0)) return fail(DOMAIN, 2)
  if (!(Hs > 0)) return fail(DOMAIN, 3)
  if (!(t > 0)) return fail(DOMAIN, 4)
  if (!(er >= 1)) return fail(DOMAIN, 5)
  if (!(lc >= 0)) return fail(DOMAIN, 6)
  if (!(lg >= 0)) return fail(DOMAIN, 7)
  if (over != 0 && !(over >= 1)) return fail(DOMAIN, 8)
  const a = 0.5 * W
  const b = a + S
  const k = a / b
  if (1 - k < 1e-12) return fail(DOMAIN, 2)
  const r = ellipRatio(k)
  let ee = over
  if (over == 0) {
    const x = PI / (2 * Hs)
    const kh = Math.exp(logSinh(x * a) - logSinh(x * b))
    ee = 1 + (er - 1) * ellipRatio(kh) / (2 * r)
  }
  const C = 4 * EPS0 * ee * r
  const Lm = MU0 / (4 * r)
  const u = PI - k * (Math.log1p(k) - Math.log1p(-k))
  const K = ellipK(k)
  const D = 4 * a * K * K * (1 - k) * (1 + k)
  const gc = (u + Math.log(4 * PI * a / t)) / D
  const gg = k * (u + Math.log(4 * PI * b / t)) / D
  const Lk = gc * lc + gg * lg
  const L = Lm + Lk
  const Z = Math.sqrt(L / C)
  const v = 1 / Math.sqrt(L * C)
  if (!finite(Z) || !finite(v) || !(L > 0)) {
    return fail(NOCONV, 0)
  }
  if (t / a >= 0.05 || k >= 0.8) warn(W_EXTRAP)
  const o = outp(0)
  setF(o, 0, ee)
  setF(o, 1, C)
  setF(o, 2, Lm)
  setF(o, 3, gc)
  setF(o, 4, gg)
  setF(o, 5, Lk)
  setF(o, 6, Z)
  setF(o, 7, v)
  setF(o, 8, Lk / L)
  publish(0, 1)
  return OK
}
