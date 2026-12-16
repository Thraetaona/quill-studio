// Plain complex arithmetic and a cascaded-matrix reflection, so a
// test never leans on the code it checks.
export type Z = readonly [number, number]

export const add = (a: Z, b: Z): Z => [a[0] + b[0], a[1] + b[1]]
export const sub = (a: Z, b: Z): Z => [a[0] - b[0], a[1] - b[1]]
export const mul = (a: Z, b: Z): Z =>
  [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
export const div = (a: Z, b: Z): Z => {
  const d = b[0] * b[0] + b[1] * b[1]
  return [(a[0] * b[0] + a[1] * b[1]) / d,
    (a[1] * b[0] - a[0] * b[1]) / d]
}
export const abs = (a: Z): number => Math.hypot(a[0], a[1])

const cosh = (a: Z): Z => [
  Math.cosh(a[0]) * Math.cos(a[1]), Math.sinh(a[0]) * Math.sin(a[1])
]
const sinh = (a: Z): Z => [
  Math.sinh(a[0]) * Math.cos(a[1]), Math.cosh(a[0]) * Math.sin(a[1])
]

interface Line {
  Z: number; v: number; alpha: number; l: number; R0: number
  Lbond: number; Cc: number
}
interface Load {
  Rc: number; Llead: number; LJ: number; CJ: number; Gp: number
}

type M = readonly [Z, Z, Z, Z]
const cascade = (a: M, b: M): M => [
  add(mul(a[0], b[0]), mul(a[1], b[2])),
  add(mul(a[0], b[1]), mul(a[1], b[3])),
  add(mul(a[2], b[0]), mul(a[3], b[2])),
  add(mul(a[2], b[1]), mul(a[3], b[3]))
]

// Series port, lossy line and junction load as ABCD matrices.
export function abcd(t: Line, q: Load, f: number): Z {
  const w = 2 * Math.PI * f
  const one: Z = [1, 0]
  const no: Z = [0, 0]
  const g: Z = [t.alpha * t.l, w * t.l / t.v]
  const series: M = [one, [0, w * t.Lbond - 1 / (w * t.Cc)], no, one]
  const line: M = [cosh(g), mul([t.Z, 0], sinh(g)),
    div(sinh(g), [t.Z, 0]), cosh(g)]
  const m = cascade(series, line)
  const y: Z = [q.Gp, w * q.CJ - 1 / (w * q.LJ)]
  const ZL = add([q.Rc, w * q.Llead], div(one, y))
  const zin = div(add(mul(m[0], ZL), m[1]),
    add(mul(m[2], ZL), m[3]))
  const R: Z = [t.R0, 0]
  return div(sub(zin, R), add(zin, R))
}
