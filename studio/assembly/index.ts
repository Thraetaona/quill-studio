// QuILL kernel.  ABI v1.  One synchronous call at a time.
import { BASE, open, close, fail, OK, MALFORMED } from './abi'
import { PI, halfPiOverAgm, comodulus } from './math'
import {
  inp, inCount, outp, outCap, publish, f, setF, DOMAIN, CAPACITY,
  NOCONV, finite
} from './abi'
import { opCpw } from './cpw'
import { opCpr, opLeads } from './device'
import { opMode, opReflect } from './circuit'
import { opGain, opCompress } from './pump'
import { opChain } from './thermal'
import { opRegister } from './homography'
import { opRoute } from './route'
import { opOutline } from './offset'
import { opPairs } from './predicates'
import { opCircle } from './circle'

export function abi(): i32 {
  return 1
}

export function base(): i32 {
  return <i32>BASE
}

function opAgm(): i32 {
  const p = inp(0)
  const m = inCount(0)
  if (outCap(0) < m) return fail(CAPACITY, 0)
  for (let i = 0; i < m; i++) {
    const k = f(p, i)
    if (!(k >= 0 && k < 1)) return fail(DOMAIN, i + 1)
  }
  const o = outp(0)
  for (let i = 0; i < m; i++) {
    const k = f(p, i)
    const v = k == 0 ? 0.5 * PI : halfPiOverAgm(1, comodulus(k))
    if (!finite(v)) return fail(NOCONV, i + 1)
    setF(o, i, v)
  }
  publish(0, m)
  return OK
}

function dispatch(op: i32): i32 {
  if (op == 1) return opCpw()
  if (op == 2) return opCpr()
  if (op == 3) return opLeads()
  if (op == 4) return opMode()
  if (op == 5) return opReflect()
  if (op == 6) return opGain()
  if (op == 7) return opCompress()
  if (op == 8) return opChain()
  if (op == 9) return opRegister()
  if (op == 10) return opRoute()
  if (op == 11) return opOutline()
  if (op == 12) return opPairs()
  if (op == 13) return opCircle()
  if (op == 14) return opAgm()
  return fail(MALFORMED, 2)
}

export function run(op: i32): i32 {
  const s = open(op)
  return close(op, s == OK ? dispatch(op) : s)
}
