// Op 8.  Cascaded passive attenuators.  KP pp. 6-9.
import {
  inp, inCount, outp, outCap, publish, f, setF, fail, DOMAIN,
  CAPACITY, OK
} from './abi'
import { H, KB } from './math'

export function bose(fr: f64, T: f64): f64 {
  if (T == 0) return 0
  const x = H * fr / (KB * T)
  return x > 700 ? 0 : 1 / Math.expm1(x)
}

export function opChain(): i32 {
  const p = inp(0)
  const rows = inp(1)
  const m = inCount(1)
  const fr = f(p, 0)
  const pin = f(p, 2)
  const duty = f(p, 3)
  if (!(fr > 0)) return fail(DOMAIN, 1)
  if (!(f(p, 1) >= 0)) return fail(DOMAIN, 2)
  if (!(pin >= 0)) return fail(DOMAIN, 3)
  if (!(duty >= 0 && duty <= 1)) return fail(DOMAIN, 4)
  if (outCap(0) < m) return fail(CAPACITY, 0)
  for (let i = 0; i < 2 * m; i++) {
    if (!(f(rows, i) >= 0)) return fail(DOMAIN, 5 + i)
  }
  let nq = bose(fr, f(p, 1))
  let pw = pin
  const o = outp(0)
  for (let i = 0; i < m; i++) {
    const x = -f(rows, 2 * i + 1) * Math.LN10 / 10
    const pass = Math.exp(x)
    const lost = -Math.expm1(x)
    nq = pass * nq + lost * bose(fr, f(rows, 2 * i))
    setF(o, 3 * i, nq)
    setF(o, 3 * i + 1, pass * pw)
    setF(o, 3 * i + 2, lost * pw * duty)
    pw = pass * pw
  }
  publish(0, m)
  return OK
}
